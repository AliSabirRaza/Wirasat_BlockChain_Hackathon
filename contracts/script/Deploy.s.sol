// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Script.sol";
import "../src/FamilyAssetRegister.sol";

contract Deploy is Script {
    function run() external returns (FamilyAssetRegister deployed) {
        uint256 interval = vm.envOr("CHECKIN_INTERVAL", uint256(120));

        vm.startBroadcast();
        deployed = new FamilyAssetRegister(interval);
        vm.stopBroadcast();

        console2.log("FamilyAssetRegister deployed at:", address(deployed));
        console2.log("Check-in interval (seconds):", interval);
    }
}
