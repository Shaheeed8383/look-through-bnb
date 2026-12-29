// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaBscConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {ERC7984} from "@openzeppelin/confidential-contracts/token/ERC7984/ERC7984.sol";

/// @notice Worthless confidential token for tests only.
contract TestDollar is ZamaBscConfig, ERC7984 {
    constructor() ERC7984("Test Dollar", "tUSD", "") {}

    /// @notice Free money, and permission for `spender` to move it, in one signature. Tests only.
    function faucetFor(address spender, uint64 amount) external {
        _mint(msg.sender, FHE.asEuint64(amount));
        _setOperator(msg.sender, spender, uint48(block.timestamp + 1 days));
    }

    function faucet(uint64 amount) external {
        _mint(msg.sender, FHE.asEuint64(amount));
    }
}
