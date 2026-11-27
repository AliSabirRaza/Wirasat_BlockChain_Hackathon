// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title FamilyAssetRegister (Wirasat)
/// @notice Append-only, tamper-evident register of hashed family asset records with
///         inactivity-based heir unlock and on-chain acknowledgment.
/// @dev IMPORTANT: View functions are not access-controlled — all on-chain data is public.
///      That is safe because only SHA-256 hashes (plus salted description hashes) are stored
///      on-chain. `canHeirAccess` is a UI signal, not a secrecy mechanism; confidentiality
///      comes from client-side AES-GCM encryption of the off-chain vault file.
contract FamilyAssetRegister {
    struct Version {
        bytes32 fileHash;   // SHA-256 of the file bytes
        bytes32 descHash;   // SHA-256 of `${saltHex}:${canonicalDesc}`
        uint64 timestamp;   // block.timestamp when recorded
    }

    struct FileRecord {     // first time a given fileHash was registered
        bool exists;
        uint256 assetId;
        uint256 version;    // 1-based
        uint64 timestamp;
    }

    address public immutable owner;
    uint256 public immutable checkInInterval; // seconds
    uint256 public lastCheckIn;
    bool public released;                     // manual release flag
    uint256 public assetCount;                // asset ids are 0..assetCount-1

    mapping(uint256 => Version[]) private _history;
    mapping(bytes32 => FileRecord) private _fileRegistry;

    address[] private _heirs;
    mapping(address => bool) public isHeir;
    mapping(address => uint256) private _heirIndex; // index + 1 into _heirs (0 = not present)
    mapping(address => uint64) public acknowledgedAt; // 0 = not acknowledged

    error NotOwner();
    error NotHeir();
    error VaultUnlocked();
    error VaultLocked();
    error InvalidInterval();
    error InvalidHash();
    error AssetNotFound(uint256 assetId);
    error ZeroAddress();
    error OwnerCannotBeHeir();
    error AlreadyHeir(address);
    error NotAnHeir(address);
    error AlreadyAcknowledged();

    event AssetAdded(uint256 indexed assetId, bytes32 fileHash, bytes32 descHash, uint64 timestamp);
    event AssetUpdated(uint256 indexed assetId, uint256 version, bytes32 fileHash, bytes32 descHash, uint64 timestamp);
    event HeirAdded(address indexed heir);
    event HeirRemoved(address indexed heir);
    event CheckedIn(uint64 timestamp);
    event Released(uint64 timestamp);
    event Acknowledged(address indexed heir, uint64 timestamp);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // NOTE: Unlock is final in this hackathon build; production would add a grace period or guardian veto.
    modifier whenLocked() {
        if (isUnlocked()) revert VaultUnlocked();
        _;
    }

    constructor(uint256 intervalSeconds) {
        if (intervalSeconds == 0) revert InvalidInterval();
        owner = msg.sender;
        checkInInterval = intervalSeconds;
        lastCheckIn = block.timestamp;
    }

    function _touch() internal {
        lastCheckIn = block.timestamp;
        emit CheckedIn(uint64(block.timestamp));
    }

    function addAsset(bytes32 fileHash, bytes32 descHash)
        external
        onlyOwner
        whenLocked
        returns (uint256 assetId)
    {
        if (fileHash == bytes32(0) || descHash == bytes32(0)) revert InvalidHash();

        assetId = assetCount;
        uint64 ts = uint64(block.timestamp);

        _history[assetId].push(Version({
            fileHash: fileHash,
            descHash: descHash,
            timestamp: ts
        }));

        if (!_fileRegistry[fileHash].exists) {
            _fileRegistry[fileHash] = FileRecord({
                exists: true,
                assetId: assetId,
                version: 1,
                timestamp: ts
            });
        }

        assetCount = assetId + 1;
        emit AssetAdded(assetId, fileHash, descHash, ts);
        _touch();
    }

    function updateAsset(uint256 assetId, bytes32 fileHash, bytes32 descHash)
        external
        onlyOwner
        whenLocked
    {
        if (assetId >= assetCount) revert AssetNotFound(assetId);
        if (fileHash == bytes32(0) || descHash == bytes32(0)) revert InvalidHash();

        uint64 ts = uint64(block.timestamp);
        _history[assetId].push(Version({
            fileHash: fileHash,
            descHash: descHash,
            timestamp: ts
        }));

        uint256 version = _history[assetId].length;
        if (!_fileRegistry[fileHash].exists) {
            _fileRegistry[fileHash] = FileRecord({
                exists: true,
                assetId: assetId,
                version: version,
                timestamp: ts
            });
        }

        emit AssetUpdated(assetId, version, fileHash, descHash, ts);
        _touch();
    }

    function addHeir(address heir) external onlyOwner whenLocked {
        if (heir == address(0)) revert ZeroAddress();
        if (heir == owner) revert OwnerCannotBeHeir();
        if (isHeir[heir]) revert AlreadyHeir(heir);

        isHeir[heir] = true;
        _heirs.push(heir);
        _heirIndex[heir] = _heirs.length;

        emit HeirAdded(heir);
        _touch();
    }

    function removeHeir(address heir) external onlyOwner whenLocked {
        if (!isHeir[heir]) revert NotAnHeir(heir);

        uint256 idx = _heirIndex[heir] - 1;
        uint256 lastIdx = _heirs.length - 1;

        if (idx != lastIdx) {
            address lastHeir = _heirs[lastIdx];
            _heirs[idx] = lastHeir;
            _heirIndex[lastHeir] = idx + 1;
        }

        _heirs.pop();
        delete _heirIndex[heir];
        isHeir[heir] = false;

        emit HeirRemoved(heir);
        _touch();
    }

    function checkIn() external onlyOwner whenLocked {
        _touch();
    }

    function releaseToHeirs() external onlyOwner whenLocked {
        released = true;
        emit Released(uint64(block.timestamp));
        _touch();
    }

    function acknowledge() external {
        if (!isHeir[msg.sender]) revert NotHeir();
        if (!isUnlocked()) revert VaultLocked();
        if (acknowledgedAt[msg.sender] != 0) revert AlreadyAcknowledged();

        uint64 ts = uint64(block.timestamp);
        acknowledgedAt[msg.sender] = ts;
        emit Acknowledged(msg.sender, ts);
    }

    function isUnlocked() public view returns (bool) {
        return released || block.timestamp > lastCheckIn + checkInInterval;
    }

    function canHeirAccess(address a) external view returns (bool) {
        return isHeir[a] && isUnlocked();
    }

    function timeRemaining() public view returns (uint256) {
        if (isUnlocked()) return 0;
        return (lastCheckIn + checkInInterval) - block.timestamp;
    }

    function getAssetHistory(uint256 assetId) external view returns (Version[] memory) {
        if (assetId >= assetCount) revert AssetNotFound(assetId);
        return _history[assetId];
    }

    function getVersionCount(uint256 assetId) external view returns (uint256) {
        if (assetId >= assetCount) revert AssetNotFound(assetId);
        return _history[assetId].length;
    }

    function lookupFile(bytes32 fileHash) external view returns (FileRecord memory) {
        return _fileRegistry[fileHash];
    }

    function getHeirs() external view returns (address[] memory) {
        return _heirs;
    }

    function getStatus()
        external
        view
        returns (
            address owner_,
            uint256 lastCheckIn_,
            uint256 interval_,
            bool released_,
            bool unlocked_,
            uint256 timeRemaining_,
            uint256 assetCount_,
            uint256 heirCount_
        )
    {
        return (
            owner,
            lastCheckIn,
            checkInInterval,
            released,
            isUnlocked(),
            timeRemaining(),
            assetCount,
            _heirs.length
        );
    }
}
