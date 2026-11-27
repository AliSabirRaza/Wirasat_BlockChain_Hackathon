// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../src/FamilyAssetRegister.sol";

contract FamilyAssetRegisterTest is Test {
    FamilyAssetRegister internal reg;

    address internal owner = address(this);
    address internal heir1 = address(0x1111);
    address internal heir2 = address(0x2222);
    address internal heir3 = address(0x3333);
    address internal stranger = address(0x9999);

    uint256 internal constant INTERVAL = 120;

    bytes32 internal constant FILE_1 = keccak256("file1");
    bytes32 internal constant DESC_1 = keccak256("desc1");
    bytes32 internal constant FILE_2 = keccak256("file2");
    bytes32 internal constant DESC_2 = keccak256("desc2");

    function setUp() public {
        vm.warp(1_700_000_000);
        reg = new FamilyAssetRegister(INTERVAL);
    }

    // 1. Constructor sets owner, interval, lastCheckIn; reverts on interval 0.
    function test_ConstructorSetsStateAndRevertsOnZeroInterval() public {
        assertEq(reg.owner(), owner);
        assertEq(reg.checkInInterval(), INTERVAL);
        assertEq(reg.lastCheckIn(), block.timestamp);

        vm.expectRevert(FamilyAssetRegister.InvalidInterval.selector);
        new FamilyAssetRegister(0);
    }

    // 2. Non-owner cannot call any owner write function (NotOwner).
    function test_NonOwnerRevertsOnAllOwnerWrites() public {
        vm.startPrank(stranger);

        vm.expectRevert(FamilyAssetRegister.NotOwner.selector);
        reg.addAsset(FILE_1, DESC_1);

        vm.expectRevert(FamilyAssetRegister.NotOwner.selector);
        reg.updateAsset(0, FILE_2, DESC_2);

        vm.expectRevert(FamilyAssetRegister.NotOwner.selector);
        reg.addHeir(heir1);

        vm.expectRevert(FamilyAssetRegister.NotOwner.selector);
        reg.removeHeir(heir1);

        vm.expectRevert(FamilyAssetRegister.NotOwner.selector);
        reg.checkIn();

        vm.expectRevert(FamilyAssetRegister.NotOwner.selector);
        reg.releaseToHeirs();

        vm.stopPrank();
    }

    // 3. addAsset stores v1; zero hash reverts.
    function test_AddAssetStoresV1AndRevertsOnZeroHash() public {
        vm.expectRevert(FamilyAssetRegister.InvalidHash.selector);
        reg.addAsset(bytes32(0), DESC_1);

        vm.expectRevert(FamilyAssetRegister.InvalidHash.selector);
        reg.addAsset(FILE_1, bytes32(0));

        uint256 assetId = reg.addAsset(FILE_1, DESC_1);
        assertEq(assetId, 0);
        assertEq(reg.assetCount(), 1);
        assertEq(reg.getVersionCount(0), 1);

        FamilyAssetRegister.Version[] memory hist = reg.getAssetHistory(0);
        assertEq(hist.length, 1);
        assertEq(hist[0].fileHash, FILE_1);
        assertEq(hist[0].descHash, DESC_1);
        assertEq(hist[0].timestamp, uint64(block.timestamp));
    }

    // 4. updateAsset appends v2 and v1 is unchanged (compare all fields).
    function test_UpdateAssetAppendsV2WithoutChangingV1() public {
        uint64 t1 = uint64(block.timestamp);
        reg.addAsset(FILE_1, DESC_1);

        vm.warp(t1 + 30);
        uint64 t2 = uint64(block.timestamp);
        reg.updateAsset(0, FILE_2, DESC_2);

        FamilyAssetRegister.Version[] memory hist = reg.getAssetHistory(0);
        assertEq(hist.length, 2);

        assertEq(hist[0].fileHash, FILE_1);
        assertEq(hist[0].descHash, DESC_1);
        assertEq(hist[0].timestamp, t1);

        assertEq(hist[1].fileHash, FILE_2);
        assertEq(hist[1].descHash, DESC_2);
        assertEq(hist[1].timestamp, t2);
    }

    // 5. updateAsset on unknown id reverts AssetNotFound.
    function test_UpdateUnknownAssetReverts() public {
        vm.expectRevert(abi.encodeWithSelector(FamilyAssetRegister.AssetNotFound.selector, 0));
        reg.updateAsset(0, FILE_1, DESC_1);
    }

    // 6. lookupFile returns first registration; registering the same fileHash again keeps original record.
    function test_LookupFileKeepsFirstRegistration() public {
        uint64 t1 = uint64(block.timestamp);
        reg.addAsset(FILE_1, DESC_1);

        vm.warp(t1 + 20);
        reg.addAsset(FILE_1, DESC_2);

        FamilyAssetRegister.FileRecord memory rec = reg.lookupFile(FILE_1);
        assertTrue(rec.exists);
        assertEq(rec.assetId, 0);
        assertEq(rec.version, 1);
        assertEq(rec.timestamp, t1);

        FamilyAssetRegister.FileRecord memory missing = reg.lookupFile(FILE_2);
        assertFalse(missing.exists);
    }

    // 7. Heir add/remove, duplicates, zero address, owner-as-heir reverts; getHeirs correct after swap-and-pop.
    function test_HeirManagementAndSwapAndPop() public {
        vm.expectRevert(FamilyAssetRegister.ZeroAddress.selector);
        reg.addHeir(address(0));

        vm.expectRevert(FamilyAssetRegister.OwnerCannotBeHeir.selector);
        reg.addHeir(owner);

        reg.addHeir(heir1);
        reg.addHeir(heir2);
        reg.addHeir(heir3);

        vm.expectRevert(abi.encodeWithSelector(FamilyAssetRegister.AlreadyHeir.selector, heir1));
        reg.addHeir(heir1);

        vm.expectRevert(abi.encodeWithSelector(FamilyAssetRegister.NotAnHeir.selector, stranger));
        reg.removeHeir(stranger);

        // Remove middle element (heir1) -> heir3 swaps into index 0
        reg.removeHeir(heir1);
        assertFalse(reg.isHeir(heir1));

        address[] memory heirs = reg.getHeirs();
        assertEq(heirs.length, 2);
        assertEq(heirs[0], heir3);
        assertEq(heirs[1], heir2);

        // Remove swapped element (heir3) -> heir2 remains
        reg.removeHeir(heir3);
        heirs = reg.getHeirs();
        assertEq(heirs.length, 1);
        assertEq(heirs[0], heir2);
    }

    // 8. Before interval: isUnlocked == false, canHeirAccess(heir) == false, timeRemaining > 0.
    function test_LockedBeforeIntervalExpires() public {
        reg.addHeir(heir1);
        vm.warp(block.timestamp + INTERVAL - 1);

        assertFalse(reg.isUnlocked());
        assertFalse(reg.canHeirAccess(heir1));
        assertEq(reg.timeRemaining(), 1);
    }

    // 9. After vm.warp(lastCheckIn + interval + 1): unlocked, heir has access, non-heir does not.
    function test_UnlocksAfterIntervalForHeirsOnly() public {
        reg.addHeir(heir1);
        vm.warp(reg.lastCheckIn() + INTERVAL + 1);

        assertTrue(reg.isUnlocked());
        assertTrue(reg.canHeirAccess(heir1));
        assertFalse(reg.canHeirAccess(stranger));
        assertEq(reg.timeRemaining(), 0);
    }

    // 10. Every owner write resets lastCheckIn (warp halfway, add asset, check timer reset).
    function test_OwnerWriteResetsCheckInTimer() public {
        uint256 t0 = reg.lastCheckIn();
        vm.warp(t0 + INTERVAL / 2);
        reg.addAsset(FILE_1, DESC_1);

        assertEq(reg.lastCheckIn(), t0 + INTERVAL / 2);
        assertEq(reg.timeRemaining(), INTERVAL);

        vm.warp(reg.lastCheckIn() + INTERVAL / 2);
        reg.checkIn();
        assertEq(reg.timeRemaining(), INTERVAL);
    }

    // 11. After unlock, all owner writes revert VaultUnlocked.
    function test_OwnerWritesRevertAfterUnlock() public {
        reg.addAsset(FILE_1, DESC_1);
        reg.addHeir(heir1);

        vm.warp(reg.lastCheckIn() + INTERVAL + 1);
        assertTrue(reg.isUnlocked());

        vm.expectRevert(FamilyAssetRegister.VaultUnlocked.selector);
        reg.addAsset(FILE_2, DESC_2);

        vm.expectRevert(FamilyAssetRegister.VaultUnlocked.selector);
        reg.updateAsset(0, FILE_2, DESC_2);

        vm.expectRevert(FamilyAssetRegister.VaultUnlocked.selector);
        reg.addHeir(heir2);

        vm.expectRevert(FamilyAssetRegister.VaultUnlocked.selector);
        reg.removeHeir(heir1);

        vm.expectRevert(FamilyAssetRegister.VaultUnlocked.selector);
        reg.checkIn();

        vm.expectRevert(FamilyAssetRegister.VaultUnlocked.selector);
        reg.releaseToHeirs();
    }

    // 12. releaseToHeirs unlocks immediately.
    function test_ReleaseToHeirsUnlocksImmediately() public {
        reg.addHeir(heir1);
        assertFalse(reg.isUnlocked());

        reg.releaseToHeirs();

        assertTrue(reg.released());
        assertTrue(reg.isUnlocked());
        assertTrue(reg.canHeirAccess(heir1));
        assertEq(reg.timeRemaining(), 0);
    }

    // 13. acknowledge: reverts while locked, reverts for non-heir, works after unlock, reverts second time.
    function test_AcknowledgeFlow() public {
        reg.addHeir(heir1);

        vm.prank(heir1);
        vm.expectRevert(FamilyAssetRegister.VaultLocked.selector);
        reg.acknowledge();

        reg.releaseToHeirs();

        vm.prank(stranger);
        vm.expectRevert(FamilyAssetRegister.NotHeir.selector);
        reg.acknowledge();

        vm.prank(heir1);
        reg.acknowledge();
        assertEq(reg.acknowledgedAt(heir1), uint64(block.timestamp));

        vm.prank(heir1);
        vm.expectRevert(FamilyAssetRegister.AlreadyAcknowledged.selector);
        reg.acknowledge();
    }
}
