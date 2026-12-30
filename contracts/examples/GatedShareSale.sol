// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {LookThrough} from "../LookThrough.sol";

/// @notice Example of another app using a clearance: a sale that stays shut unless the company's owners are clear.
contract GatedShareSale {
    LookThrough public immutable lookThrough;
    uint256 public immutable companyId;
    uint256 public constant MAX_AGE = 90 days;

    mapping(address => uint256) public reserved;

    error OwnersNotCleared();

    constructor(LookThrough lookThrough_, uint256 companyId_) {
        lookThrough = lookThrough_;
        companyId = companyId_;
    }

    /// @notice Needs a pass at 10% or stricter under India's majority-stake rule, no older than 90 days.
    function isOpen() public view returns (bool) {
        (bool valid, , uint32 limitBps, LookThrough.Rule rule, , uint64 clearedAt) = lookThrough.clearance(companyId);
        return
            valid &&
            limitBps <= 1_000 &&
            rule == LookThrough.Rule.IndiaMajorityStake &&
            block.timestamp <= clearedAt + MAX_AGE;
    }

    function reserve(uint256 shares) external {
        if (!isOpen()) revert OwnersNotCleared();
        reserved[msg.sender] += shares;
    }
}
