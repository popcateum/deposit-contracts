// SPDX-License-Identifier: MIT
pragma solidity 0.8.19;

interface IStandardDepositV2 {
    function deposit(bytes calldata pubkey, bytes calldata withdrawal_credentials,
        bytes calldata signature, bytes32 deposit_data_root) external payable;
}

/// @notice Atomically forwards 1..100 signed initial deposits to the pinned
/// standard contract. Amounts are in gwei: 32 POP for 0x00/0x01 credentials,
/// 32..2048 POP for compounding 0x02 credentials. No owner or upgrade path.
/// @dev BLS signatures and prior deposits through other routes must be checked
/// off chain. The standard contract checks the data root, but not BLS validity.
contract BatchDepositV2 {
    uint256 public constant MAX_BATCH_SIZE = 100;
    bytes32 public constant DEPOSIT_CODEHASH =
        0x6c029a231254fadb724d63be769f75eedd66362df034a3e663252b49d062a666;
    IStandardDepositV2 public immutable depositContract;
    mapping(bytes32 => bool) public deposited;

    struct DepositData {
        bytes pubkey;
        bytes withdrawal_credentials;
        bytes signature;
        bytes32 deposit_data_root;
        uint64 amount;
    }
    event BatchDeposited(address indexed sender, uint256 count, uint256 totalValue);

    constructor(address target) {
        require(target.codehash == DEPOSIT_CODEHASH, "Wrong deposit contract");
        depositContract = IStandardDepositV2(target);
    }

    function batchDeposit(DepositData[] calldata deposits) external payable {
        uint256 count = deposits.length;
        require(count > 0 && count <= MAX_BATCH_SIZE, "Batch size must be 1..100");
        require(address(depositContract).codehash == DEPOSIT_CODEHASH, "Deposit code changed");
        uint256 totalValue;
        for (uint256 i = 0; i < count; i++) {
            DepositData calldata d = deposits[i];
            require(d.pubkey.length == 48, "Invalid pubkey length");
            require(d.signature.length == 96, "Invalid signature length");
            require(d.withdrawal_credentials.length == 32, "Invalid credentials length");
            bytes1 prefix = d.withdrawal_credentials[0];
            require(prefix <= 0x02, "Invalid credentials prefix");
            if (prefix == 0x00) {
                require(bytes32(d.withdrawal_credentials) != bytes32(0), "Empty BLS credentials");
            } else {
                require(bytes11(d.withdrawal_credentials[1:12]) == bytes11(0), "Invalid credentials padding");
                require(address(bytes20(d.withdrawal_credentials[12:32])) != address(0), "Empty withdrawal address");
            }
            require(d.amount >= 32e9 && d.amount <= 2048e9, "Amount must be 32..2048 POP");
            require(d.amount == 32e9 || prefix == 0x02, "Variable amount requires 0x02");
            totalValue += uint256(d.amount) * 1 gwei;
        }
        require(msg.value == totalValue, "Incorrect total value");
        for (uint256 i = 0; i < count; i++) {
            DepositData calldata d = deposits[i];
            bytes32 key = keccak256(d.pubkey);
            require(!deposited[key], "Pubkey already submitted through batch");
            deposited[key] = true;
            depositContract.deposit{value: uint256(d.amount) * 1 gwei}(
                d.pubkey, d.withdrawal_credentials, d.signature, d.deposit_data_root
            );
        }
        emit BatchDeposited(msg.sender, count, totalValue);
    }
}
