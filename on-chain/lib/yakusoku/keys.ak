//// How claim trees name people and amounts, so the off-chain calculator and
//// the scripts agree byte for byte without depending on a CBOR encoder.

use aiken/crypto.{blake2b_224}
use aiken/primitive/bytearray
use cardano/address.{Address, Inline, Script, VerificationKey}
use cardano/transaction.{OutputReference}

/// A unique name from a UTxO the same transaction spends: blake2b-224 of the
/// transaction id and the 2-byte big-endian output index. Seasons, vaults and
/// bond records are named this way, so one seed names one thing, once.
pub fn seed_name(seed: OutputReference) -> ByteArray {
  blake2b_224(
    bytearray.concat(
      seed.transaction_id,
      bytearray.from_int_big_endian(seed.output_index, 2),
    ),
  )
}

/// An address as its CIP-19 bytes with the network nibble set to 0: the
/// header byte, the payment hash, then the stake hash if there is one. The
/// off-chain side decodes the bech32 address and clears the low nibble.
pub fn address_key(address: Address) -> ByteArray {
  let (payment_kind, payment) =
    when address.payment_credential is {
      VerificationKey(hash) -> (0, hash)
      Script(hash) -> (1, hash)
    }
  when address.stake_credential is {
    None ->
      bytearray.concat(bytearray.push(#"", 0x60 + payment_kind * 16), payment)
    Some(Inline(VerificationKey(stake))) ->
      bytearray.concat(
        bytearray.push(#"", payment_kind * 16),
        bytearray.concat(payment, stake),
      )
    Some(Inline(Script(stake))) ->
      bytearray.concat(
        bytearray.push(#"", 0x20 + payment_kind * 16),
        bytearray.concat(payment, stake),
      )
    // Pointer addresses can't claim.
    _ -> fail @"pointer addresses are not supported"
  }
}

/// An amount as a tree value: 16 bytes, big-endian.
pub fn amount_value(amount: Int) -> ByteArray {
  bytearray.from_int_big_endian(amount, 16)
}

test a_base_address_key() {
  address_key(
    Address {
      payment_credential: VerificationKey(
        #"00000000000000000000000000000000000000000000000000000001",
      ),
      stake_credential: Some(
        Inline(
          VerificationKey(
            #"00000000000000000000000000000000000000000000000000000002",
          ),
        ),
      ),
    },
  ) == #"000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000002"
}

test an_enterprise_script_address_key() {
  address_key(
    Address {
      payment_credential: Script(
        #"00000000000000000000000000000000000000000000000000000001",
      ),
      stake_credential: None,
    },
  ) == #"7000000000000000000000000000000000000000000000000000000001"
}
