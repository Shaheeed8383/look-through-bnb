// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint32, euint64, externalEuint32, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {Multicall} from "@openzeppelin/contracts/utils/Multicall.sol";
import {IERC7984} from "@openzeppelin/confidential-contracts/interfaces/IERC7984.sol";

/// @title Look-Through
/// @notice Adds up a person's hidden stake across layers of companies while every shareholding stays encrypted,
///         and releases an investor's money only if nobody reaches the agreed limit.
/// @dev Public: which companies own which, number of register lines, the limit, one pass/fail answer per case.
///      Encrypted: every person's ID, every percentage, every combined total, the money amount.
///      Units: a stake is in basis points (10_000 = 100%). Combined totals are scaled so 100% = 1e12.
contract LookThrough is ZamaBscConfig, Multicall {
    uint256 public constant MAX_LINES = 8; // lines in one register
    uint256 public constant MAX_NODES = 24; // lines visited in one case
    uint256 public constant MAX_PEOPLE = 16; // person lines in one case
    uint256 public constant MAX_DEPTH = 3; // the target plus two layers of holding companies
    uint32 internal constant FULL = 10_000;

    /// @notice How a stake held through companies is counted.
    enum Rule {
        // Multiply the percentages along each chain, then add the chains together.
        Proportional,
        // Count a company's whole holding, but only for a person who holds more than half of it at every level.
        // Direct shares are added on top, and somebody with only direct shares is not reported. This follows the
        // majority-stake test for bodies corporate in India's Significant Beneficial Owner Rules, 2018.
        IndiaMajorityStake,
        // The same majority test, but direct shares alone are enough. This follows the share test in Schedule 1A of
        // the UK Companies Act 2006.
        MajorityStake
    }

    enum Status {
        None,
        Open,
        Computed,
        Released,
        Refunded
    }

    struct Company {
        string name;
        address admin; // files the register and consents to checks
        address secretary; // signs the register
        address treasury; // receives released money
        uint256 version; // latest filed register
        uint256 approvedVersion; // latest signed register
    }

    struct Line {
        uint256 company; // a registered company, or 0 for a person
        euint64 person; // ignored for a company line
        euint32 stake;
    }

    struct Node {
        uint256 company; // whose register this line is in
        uint256 line;
        uint256 parent; // node index + 1; 0 for a line of the target
        uint256 depth;
        bool isPerson;
    }

    struct Case {
        uint256 target;
        address investor;
        address regulator;
        uint32 limitBps;
        Rule rule;
        bool inclusive; // true: "limit or more"; false: "more than limit"
        uint64 deadline;
        Status status;
        uint256 consentsLeft;
        uint256 weighed; // nodes whose weight is computed
        uint256 scored; // people whose total is computed
        ebool anyOver;
        ebool cleared;
        euint64 escrow;
        bool funded;
        uint64 clearedAt;
    }

    address public immutable registrar;
    IERC7984 public immutable token;
    /// @notice True on a public test deployment: anyone may add companies and play every role with one wallet.
    bool public immutable sandbox;

    uint256 public companyCount;
    uint256 public caseCount;
    mapping(address => bool) public isRegulator;
    mapping(uint256 => Company) public companies;
    mapping(uint256 => mapping(uint256 => Line[])) private _registers; // company => version => lines
    mapping(uint256 => mapping(uint256 => ebool)) private _valid; // company => version => well formed

    mapping(uint256 => uint256) private _lastCleared; // company => its latest passed case

    mapping(uint256 => Case) private _cases;
    mapping(uint256 => Node[]) private _nodes;
    mapping(uint256 => uint256[]) private _people; // case => node indexes of people
    mapping(uint256 => uint256[]) private _involved; // case => companies whose registers are read
    mapping(uint256 => mapping(uint256 => uint256)) public caseVersion; // case => company => register version used
    mapping(uint256 => mapping(uint256 => bool)) public hasConsented;
    mapping(uint256 => mapping(uint256 => euint64)) private _weight; // case => node => weight
    mapping(uint256 => mapping(uint256 => euint64)) private _flaggedPerson; // case => person index
    mapping(uint256 => mapping(uint256 => euint64)) private _flaggedTotal;

    event RegulatorSet(address indexed regulator, bool allowed);
    event CompanyAdded(uint256 indexed companyId, string name);
    event RegisterFiled(uint256 indexed companyId, uint256 version, uint256 lines);
    event RegisterApproved(uint256 indexed companyId, uint256 version);
    event CaseOpened(uint256 indexed caseId, uint256 indexed target, address indexed investor);
    event Consented(uint256 indexed caseId, uint256 indexed companyId);
    event Funded(uint256 indexed caseId);
    event Computed(uint256 indexed caseId, bytes32 clearedHandle);
    event Settled(uint256 indexed caseId, bool cleared);
    event Cancelled(uint256 indexed caseId);

    error NotAllowed();
    error BadInput();
    error BadStatus();
    error UnknownCompany();
    error RegisterNotApproved(uint256 companyId);
    error TooDeep();
    error TooManyLines();
    error ConsentMissing();
    error StaleRegister(uint256 companyId);
    error Expired();

    constructor(IERC7984 token_, bool sandbox_) {
        // A sandbox has no trusted registrar, so it must never hold real money.
        if (sandbox_ && block.chainid == 56) revert NotAllowed();
        registrar = msg.sender;
        token = token_;
        sandbox = sandbox_;
    }

    // ------------------------------------------------------------------ setup

    function setRegulator(address regulator, bool allowed) external {
        if (msg.sender != registrar) revert NotAllowed();
        isRegulator[regulator] = allowed;
        emit RegulatorSet(regulator, allowed);
    }

    function addCompany(
        string calldata name,
        address admin,
        address secretary,
        address treasury
    ) external returns (uint256 id) {
        if (!sandbox && msg.sender != registrar) revert NotAllowed();
        if (admin == address(0) || secretary == address(0) || treasury == address(0)) revert BadInput();
        if (!sandbox && admin == secretary) revert BadInput();
        id = ++companyCount;
        companies[id] = Company(name, admin, secretary, treasury, 0, 0);
        emit CompanyAdded(id, name);
    }

    // -------------------------------------------------------------- registers

    /// @notice File a full shareholder register. Nothing is revealed if it is wrong; the encrypted validity flag
    ///         is readable by the filer and the secretary, and a wrong register can never pass a case.
    function fileRegister(
        uint256 companyId,
        uint256[] calldata holderCompanies,
        externalEuint64[] calldata people,
        externalEuint32[] calldata stakes,
        bytes calldata inputProof
    ) external returns (uint256 version) {
        Company storage c = companies[companyId];
        if (msg.sender != c.admin) revert NotAllowed();
        uint256 n = holderCompanies.length;
        if (n == 0 || n != people.length || n != stakes.length) revert BadInput();
        if (n > MAX_LINES) revert TooManyLines();

        version = ++c.version;
        Line[] storage lines = _registers[companyId][version];
        euint32[] memory capped = new euint32[](n);
        ebool ok = FHE.asEbool(true);
        euint64[] memory ids = new euint64[](n);
        ebool[] memory named = new ebool[](n);

        for (uint256 i = 0; i < n; ++i) {
            uint256 holder = holderCompanies[i];
            if (holder > companyCount || holder == companyId) revert UnknownCompany();
            euint64 person = FHE.fromExternal(people[i], inputProof);
            euint32 stake = FHE.fromExternal(stakes[i], inputProof);

            // Capping just above 100% means a huge number cannot wrap around and still add up to 100%.
            capped[i] = FHE.min(stake, FULL + 1);
            if (holder == 0) {
                // A person with shares must have an ID. ID 0 with 0% is a blank padding line.
                ids[i] = person;
                named[i] = FHE.ne(person, uint64(0));
                ok = FHE.and(ok, FHE.or(named[i], FHE.eq(stake, uint32(0))));
                // One line per person: splitting 60% into 30% + 30% must not hide a majority.
                for (uint256 j = 0; j < i; ++j) {
                    if (holderCompanies[j] != 0) continue;
                    ok = FHE.and(ok, FHE.not(FHE.and(named[i], FHE.eq(person, ids[j]))));
                }
            } else {
                for (uint256 j = 0; j < i; ++j) if (holderCompanies[j] == holder) revert BadInput();
            }

            FHE.allowThis(person);
            FHE.allowThis(stake);
            FHE.allow(person, c.admin);
            FHE.allow(stake, c.admin);
            FHE.allow(person, c.secretary);
            FHE.allow(stake, c.secretary);
            lines.push(Line(holder, person, stake));
        }

        ok = FHE.and(ok, FHE.eq(FHE.sum(capped), FULL));
        FHE.allowThis(ok);
        FHE.allow(ok, c.admin);
        FHE.allow(ok, c.secretary);
        _valid[companyId][version] = ok;
        emit RegisterFiled(companyId, version, n);
    }

    /// @notice The company secretary signs a specific version, after decrypting and checking it.
    function approveRegister(uint256 companyId, uint256 version) external {
        Company storage c = companies[companyId];
        if (msg.sender != c.secretary) revert NotAllowed();
        if (version == 0 || version != c.version) revert BadInput();
        c.approvedVersion = version;
        emit RegisterApproved(companyId, version);
    }

    // ------------------------------------------------------------------ cases

    /// @notice Ask whether anyone behind `target` reaches `limitBps`.
    /// @dev Every company whose register is read must consent to this exact question. Without that, anyone could
    ///      repeat the check with different limits and work out the encrypted numbers.
    function openCase(
        uint256 target,
        address regulator,
        uint32 limitBps,
        Rule rule,
        bool inclusive,
        uint64 deadline
    ) external returns (uint256 caseId) {
        if (target == 0 || target > companyCount) revert UnknownCompany();
        if ((!sandbox && !isRegulator[regulator]) || regulator == address(0) || limitBps == 0 || limitBps > FULL || deadline <= block.timestamp) {
            revert BadInput();
        }
        caseId = ++caseCount;
        Case storage k = _cases[caseId];
        k.target = target;
        k.investor = msg.sender;
        k.regulator = regulator;
        k.limitBps = limitBps;
        k.rule = rule;
        k.inclusive = inclusive;
        k.deadline = deadline;
        k.status = Status.Open;

        // Lay out the ownership tree. Its shape is public, so this needs no encryption.
        Node[] storage nodes = _nodes[caseId];
        _readCompany(caseId, target, 0, 1);
        for (uint256 i = 0; i < nodes.length; ++i) {
            Node memory node = nodes[i];
            if (node.isPerson) {
                _people[caseId].push(i);
                continue;
            }
            // Also stops circular ownership: a loop always runs past the depth limit.
            if (node.depth == MAX_DEPTH) revert TooDeep();
            uint256 holder = _registers[node.company][caseVersion[caseId][node.company]][node.line].company;
            _readCompany(caseId, holder, i + 1, node.depth + 1);
        }
        if (_people[caseId].length > MAX_PEOPLE) revert TooManyLines();
        k.consentsLeft = _involved[caseId].length;
        emit CaseOpened(caseId, target, msg.sender);
    }

    function _readCompany(uint256 caseId, uint256 companyId, uint256 parent, uint256 depth) private {
        uint256 version = caseVersion[caseId][companyId];
        if (version == 0) {
            Company storage c = companies[companyId];
            version = c.approvedVersion;
            if (version == 0 || version != c.version) revert RegisterNotApproved(companyId);
            caseVersion[caseId][companyId] = version;
            _involved[caseId].push(companyId);
        }
        Line[] storage lines = _registers[companyId][version];
        Node[] storage nodes = _nodes[caseId];
        if (nodes.length + lines.length > MAX_NODES) revert TooManyLines();
        for (uint256 i = 0; i < lines.length; ++i) {
            nodes.push(Node(companyId, i, parent, depth, lines[i].company == 0));
        }
    }

    function consent(uint256 caseId, uint256 companyId) external {
        Case storage k = _cases[caseId];
        if (k.status != Status.Open) revert BadStatus();
        if (msg.sender != companies[companyId].admin) revert NotAllowed();
        if (caseVersion[caseId][companyId] == 0 || hasConsented[caseId][companyId]) revert BadInput();
        hasConsented[caseId][companyId] = true;
        --k.consentsLeft;
        emit Consented(caseId, companyId);
    }

    /// @notice Lock the investment. The investor must first make this contract an operator on the token.
    function fund(uint256 caseId, externalEuint64 amount, bytes calldata inputProof) external {
        Case storage k = _cases[caseId];
        if (k.status != Status.Open) revert BadStatus();
        if (msg.sender != k.investor) revert NotAllowed();
        if (k.funded) revert BadInput();
        k.funded = true;
        euint64 wanted = FHE.fromExternal(amount, inputProof);
        FHE.allowTransient(wanted, address(token));
        euint64 moved = token.confidentialTransferFrom(msg.sender, address(this), wanted);
        k.escrow = moved; // the amount that really arrived, which is 0 if the balance was too small
        FHE.allowThis(moved);
        FHE.allow(moved, k.investor);
        FHE.allow(moved, companies[k.target].admin);
        emit Funded(caseId);
    }

    /// @notice Do up to `steps` pieces of the calculation. Anyone may call this until it finishes.
    function compute(uint256 caseId, uint256 steps) external {
        Case storage k = _cases[caseId];
        if (k.status != Status.Open) revert BadStatus();
        if (block.timestamp > k.deadline) revert Expired();
        if (k.consentsLeft != 0) revert ConsentMissing();
        _requireFresh(caseId);

        uint256 nodeCount = _nodes[caseId].length;
        for (; steps > 0 && k.weighed < nodeCount; --steps) _weigh(caseId, k.weighed++);
        uint256 people = _people[caseId].length;
        for (; steps > 0 && k.weighed == nodeCount && k.scored < people; --steps) _score(caseId, k, k.scored++);
        if (k.weighed == nodeCount && k.scored == people) _conclude(caseId, k);
    }

    function _weigh(uint256 caseId, uint256 i) private {
        Node memory node = _nodes[caseId][i];
        euint32 stake = _registers[node.company][caseVersion[caseId][node.company]][node.line].stake;
        bool majority = _cases[caseId].rule != Rule.Proportional;
        euint64 w;
        if (node.parent == 0) {
            w = FHE.asEuint64(stake);
        } else if (majority) {
            w = FHE.select(FHE.gt(stake, FULL / 2), _weight[caseId][node.parent - 1], FHE.asEuint64(0));
        } else {
            w = FHE.mul(_weight[caseId][node.parent - 1], FHE.asEuint64(stake));
        }
        // Bring every person to the same scale, however many layers down they are.
        uint256 missing = MAX_DEPTH - (majority ? 1 : node.depth);
        if (node.isPerson && missing != 0) w = FHE.mul(w, uint64(uint256(FULL) ** missing));
        FHE.allowThis(w);
        _weight[caseId][i] = w;
    }

    function _score(uint256 caseId, Case storage k, uint256 p) private {
        uint256[] storage people = _people[caseId];
        uint256 n = people.length;
        euint64 me = _personOf(caseId, people[p]);
        euint64 zero = FHE.asEuint64(0);
        euint64[] memory parts = new euint64[](n);
        for (uint256 q = 0; q < n; ++q) {
            euint64 w = _weight[caseId][people[q]];
            parts[q] = q == p ? w : FHE.select(FHE.eq(me, _personOf(caseId, people[q])), w, zero);
        }
        euint64 total = FHE.sum(parts);
        uint64 limit = uint64(k.limitBps) * 1e8;
        ebool over = k.inclusive ? FHE.ge(total, limit) : FHE.gt(total, limit);
        if (k.rule == Rule.IndiaMajorityStake) over = FHE.and(over, _holdsIndirectly(caseId, parts));

        // The regulator can open only people over the limit. Everyone else reads as 0, even to the regulator.
        euint64 flaggedPerson = FHE.select(over, me, zero);
        euint64 flaggedTotal = FHE.select(over, total, zero);
        FHE.allowThis(flaggedPerson);
        FHE.allowThis(flaggedTotal);
        FHE.allow(flaggedPerson, k.regulator);
        FHE.allow(flaggedTotal, k.regulator);
        _flaggedPerson[caseId][p] = flaggedPerson;
        _flaggedTotal[caseId][p] = flaggedTotal;

        k.anyOver = p == 0 ? over : FHE.or(k.anyOver, over);
        FHE.allowThis(k.anyOver);
    }

    /// @dev True if any of this person's counted stake comes through another company.
    function _holdsIndirectly(uint256 caseId, euint64[] memory parts) private returns (ebool) {
        uint256[] storage people = _people[caseId];
        uint256 n;
        for (uint256 q = 0; q < parts.length; ++q) if (_nodes[caseId][people[q]].parent != 0) ++n;
        if (n == 0) return FHE.asEbool(false);
        euint64[] memory indirect = new euint64[](n);
        for (uint256 q = parts.length; q > 0; --q) {
            if (_nodes[caseId][people[q - 1]].parent != 0) indirect[--n] = parts[q - 1];
        }
        return FHE.gt(FHE.sum(indirect), uint64(0));
    }

    function _conclude(uint256 caseId, Case storage k) private {
        uint256[] storage involved = _involved[caseId];
        // With no person anywhere in the tree nobody was checked, so the case must not pass.
        ebool ok = _people[caseId].length == 0 ? FHE.asEbool(false) : FHE.not(k.anyOver);
        for (uint256 i = 0; i < involved.length; ++i) {
            ebool valid = _valid[involved[i]][caseVersion[caseId][involved[i]]];
            ok = FHE.and(ok, valid);
            FHE.allow(valid, k.regulator);
        }
        FHE.allowThis(ok);
        FHE.makePubliclyDecryptable(ok);
        k.cleared = ok;
        k.status = Status.Computed;
        emit Computed(caseId, ebool.unwrap(ok));
    }

    /// @notice Post the network-signed answer. Pass: money goes to the target. Fail: it goes back to the investor.
    function settle(uint256 caseId, bool cleared, bytes calldata decryptionProof) external {
        Case storage k = _cases[caseId];
        if (k.status != Status.Computed) revert BadStatus();
        if (block.timestamp > k.deadline) revert Expired();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = ebool.unwrap(k.cleared);
        FHE.checkSignatures(handles, abi.encode(cleared), decryptionProof);
        if (cleared) _requireFresh(caseId); // a register changed after the check cannot release money

        k.status = cleared ? Status.Released : Status.Refunded;
        if (cleared) {
            k.clearedAt = uint64(block.timestamp);
            _lastCleared[k.target] = caseId;
        }
        _pay(k, cleared ? companies[k.target].treasury : k.investor);
        emit Settled(caseId, cleared);
    }

    /// @notice The investor can take the money back after the deadline, or as soon as any register changes.
    function cancel(uint256 caseId) external {
        Case storage k = _cases[caseId];
        if (msg.sender != k.investor) revert NotAllowed();
        if (k.status != Status.Open && k.status != Status.Computed) revert BadStatus();
        if (block.timestamp <= k.deadline && staleCompany(caseId) == 0) revert BadStatus();
        k.status = Status.Refunded;
        _pay(k, k.investor);
        emit Cancelled(caseId);
    }

    function _pay(Case storage k, address to) private {
        if (!k.funded) return;
        FHE.allowTransient(k.escrow, address(token));
        token.confidentialTransfer(to, k.escrow);
    }

    function _requireFresh(uint256 caseId) private view {
        uint256 stale = staleCompany(caseId);
        if (stale != 0) revert StaleRegister(stale);
    }

    function _personOf(uint256 caseId, uint256 nodeIndex) private view returns (euint64) {
        Node memory node = _nodes[caseId][nodeIndex];
        return _registers[node.company][caseVersion[caseId][node.company]][node.line].person;
    }

    // ------------------------------------------------------------------ views

    /// @notice Lets another contract, such as a tokenised-share sale, require a current clearance.
    /// @return valid False if the company never passed, or any register behind the answer has changed since.
    /// @dev The caller must check that the limit, rule and age are strict enough for its own use.
    function clearance(
        uint256 companyId
    ) external view returns (bool valid, uint256 caseId, uint32 limitBps, Rule rule, bool inclusive, uint64 clearedAt) {
        caseId = _lastCleared[companyId];
        Case storage k = _cases[caseId];
        valid = caseId != 0 && staleCompany(caseId) == 0;
        return (valid, caseId, k.limitBps, k.rule, k.inclusive, k.clearedAt);
    }

    /// @notice First company that filed a newer register since the case opened, or 0.
    function staleCompany(uint256 caseId) public view returns (uint256) {
        uint256[] storage involved = _involved[caseId];
        for (uint256 i = 0; i < involved.length; ++i) {
            if (companies[involved[i]].version != caseVersion[caseId][involved[i]]) return involved[i];
        }
        return 0;
    }

    function getCase(uint256 caseId) external view returns (Case memory) {
        return _cases[caseId];
    }

    function involvedCompanies(uint256 caseId) external view returns (uint256[] memory) {
        return _involved[caseId];
    }

    function caseSize(uint256 caseId) external view returns (uint256 nodes, uint256 people) {
        return (_nodes[caseId].length, _people[caseId].length);
    }

    function registerLine(uint256 companyId, uint256 version, uint256 i) external view returns (Line memory) {
        return _registers[companyId][version][i];
    }

    function registerValid(uint256 companyId, uint256 version) external view returns (ebool) {
        return _valid[companyId][version];
    }

    function flagged(uint256 caseId, uint256 p) external view returns (euint64 person, euint64 total) {
        return (_flaggedPerson[caseId][p], _flaggedTotal[caseId][p]);
    }
}
