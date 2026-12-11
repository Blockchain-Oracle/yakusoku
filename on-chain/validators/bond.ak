//// The account as a bond's issuer (Membership): `bond_admin(A)` is the issuer
//// and the vault authority the library's event_triggered bond trusts.
////
//// The library trusts its issuer completely, and one issuer approval
//// satisfies every issuer check in a transaction, so the account narrows what
//// an approval can do. A bond's ids are written once, with the team's
//// approval, into a record this script mints and keeps at its own address,
//// named from a seed. Every issuer action names its record and must fit it:
//// - registering creates no vault;
//// - creating a vault spends its seed and names the vault from it, puts
////   exactly the vault NFT and ada at the vault, with the record's coupon
////   policy, and touches neither the registry nor any certificate;
//// - an issuer-triggered step creates no vault and changes no registry.

use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash}
use cardano/address.{Address, Credential, Script}
use cardano/assets.{AssetName, PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{InlineDatum, Output, OutputReference, Transaction}
use contracts_library/event_triggered/types.{VaultDatum} as bond_types
use contracts_library/withdraw_zero.{accept_registration}
use yakusoku/auth.{team_approves}
use yakusoku/fixtures.{alice, mallory, now} as fx
use yakusoku/keys.{seed_name}
use yakusoku/read.{must}

/// A bond's ids, fixed when the team opens it.
pub type BondRecord {
  /// The library vault NFT policy (its authority is this script).
  vault_nft: PolicyId,
  /// The vault validator (principal and vault NFT policy applied).
  vault: ScriptHash,
  /// The bond's coupon policy: the only one its vaults may honour.
  cnt_policy: PolicyId,
  /// The registry node policy of the CIP-113 core.
  registry: PolicyId,
  /// The programmable-logic base that holds members' certificates.
  certificates: ScriptHash,
  /// The least ada a new vault holds.
  reserve: Int,
}

pub type RecordAction {
  Open { seed: OutputReference }
  Retire
}

pub type BondAction {
  Register { bond: AssetName }
  CreateVault { bond: AssetName, seed: OutputReference }
  Trigger { bond: AssetName }
}

fn mints_under(self: Transaction, policy: PolicyId) -> Bool {
  !dict.is_empty(assets.tokens(self.mint, policy))
}

fn bond_of(redeemer: BondAction) -> AssetName {
  when redeemer is {
    Register { bond } -> bond
    CreateVault { bond, .. } -> bond
    Trigger { bond } -> bond
  }
}

/// The vault this transaction creates fits the record.
fn vault_ok(self: Transaction, record: BondRecord, seed: OutputReference) -> Bool {
  let name = seed_name(seed)
  expect [output] =
    list.filter(
      self.outputs,
      fn(output) { assets.quantity_of(output.value, record.vault_nft, name) == 1 },
    )
  expect InlineDatum(raw) = output.datum
  expect vault: VaultDatum = raw
  and {
    must(
      list.any(self.inputs, fn(i) { i.output_reference == seed }),
      @"the vault's seed must be spent",
    ),
    must(
      dict.to_pairs(assets.tokens(self.mint, record.vault_nft)) == [
        Pair(name, 1),
      ],
      @"the vault is named from its seed",
    ),
    must(
      output.address == Address {
        payment_credential: Script(record.vault),
        stake_credential: None,
      },
      @"the vault NFT goes to the bond's vault",
    ),
    must(
      vault == VaultDatum { cnt_policy: record.cnt_policy },
      @"the vault honours only the bond's coupons",
    ),
    must(output.reference_script == None, @"no reference script"),
    must(
      assets.without_lovelace(output.value) == assets.from_asset(
        record.vault_nft,
        name,
        1,
      ),
      @"a vault holds only ada and its NFT",
    ),
    must(
      assets.lovelace_of(output.value) >= record.reserve,
      @"the vault starts with its reserve",
    ),
    must(!mints_under(self, record.registry), @"creating a vault registers nothing"),
    must(
      !list.any(
        self.inputs,
        fn(i) { i.output.address.payment_credential == Script(record.certificates) },
      ),
      @"creating a vault moves no certificate",
    ),
  }
}

validator bond_admin(a: PolicyId) {
  mint(redeemer: RecordAction, policy: PolicyId, self: Transaction) {
    when redeemer is {
      Open { seed } -> {
        let name = seed_name(seed)
        expect [output] =
          list.filter(
            self.outputs,
            fn(output) { assets.quantity_of(output.value, policy, name) == 1 },
          )
        expect InlineDatum(raw) = output.datum
        expect record: BondRecord = raw
        and {
          must(
            list.any(self.inputs, fn(i) { i.output_reference == seed }),
            @"the record's seed must be spent",
          ),
          must(
            dict.to_pairs(assets.tokens(self.mint, policy)) == [Pair(name, 1)],
            @"one record, named from its seed",
          ),
          must(
            output.address.payment_credential == Script(policy),
            @"the record stays with this script",
          ),
          must(output.reference_script == None, @"no reference script"),
          must(record.reserve >= 0, @"the reserve can't be negative"),
          must(team_approves(self, a), @"only the team opens a bond"),
        }
      }
      Retire ->
        and {
          must(
            list.all(
              dict.to_pairs(assets.tokens(self.mint, policy)),
              fn(pair) { pair.2nd < 0 },
            ),
            @"retiring only burns",
          ),
          must(team_approves(self, a), @"only the team retires a bond"),
        }
    }
  }

  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(own) = transaction.find_input(self.inputs, own_ref)
    expect Script(policy) = own.output.address.payment_credential
    expect [Pair(name, 1)] =
      dict.to_pairs(assets.tokens(own.output.value, policy))
    // A record leaves only as it burns (the mint checks the team).
    must(
      assets.quantity_of(self.mint, policy, name) == -1,
      @"a record leaves only as it burns",
    )
  }

  withdraw(redeemer: BondAction, own: Credential, self: Transaction) {
    expect Script(own_hash) = own
    expect record: BondRecord =
      read.inline(read.record(self, own_hash, bond_of(redeemer)))
    and {
      must(team_approves(self, a), @"only the team acts as the issuer"),
      when redeemer is {
        Register { .. } ->
          must(
            !mints_under(self, record.vault_nft),
            @"registering creates no vault",
          )
        CreateVault { seed, .. } -> vault_ok(self, record, seed)
        Trigger { .. } ->
          must(
            !mints_under(self, record.vault_nft) && !mints_under(
              self,
              record.registry,
            ),
            @"a trigger creates no vault and registers nothing",
          )
      },
    }
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests

const admin = #"b4000000000000000000000000000000000000000000000000000001"

const vault_nft = #"b5000000000000000000000000000000000000000000000000000001"

const vault_hash = #"b6000000000000000000000000000000000000000000000000000001"

const coupons = #"b7000000000000000000000000000000000000000000000000000001"

const registry = #"3083d387537f9318b6ff5aeab7de5f5629d26495319b8fafd409222a"

const plb = #"be59f7750a5d947bb649e70d574d066791ec34a1dfee2a087c8511e3"

fn a_record() -> BondRecord {
  BondRecord {
    vault_nft,
    vault: vault_hash,
    cnt_policy: coupons,
    registry,
    certificates: plb,
    reserve: 10_000_000,
  }
}

fn bond() -> AssetName {
  seed_name(fx.oref(50))
}

fn record_input() -> transaction.Input {
  fx.record(
    51,
    Address { payment_credential: Script(admin), stake_credential: None },
    assets.from_lovelace(2_000_000) |> assets.add(admin, bond(), 1),
    a_record(),
  )
}

fn seed_input(index: Int) -> transaction.Input {
  fx.record(index, fx.person(alice), assets.from_lovelace(5_000_000), Void)
}

fn vault_output(name: AssetName, cnt_policy: PolicyId, extra: Int) -> Output {
  Output {
    address: Address {
      payment_credential: Script(vault_hash),
      stake_credential: None,
    },
    value: assets.from_lovelace(10_000_000)
      |> assets.add(vault_nft, name, 1)
      |> assets.add(mallory, "junk", extra),
    datum: InlineDatum(VaultDatum { cnt_policy }),
    reference_script: None,
  }
}

fn as_issuer(
  signers: List<ByteArray>,
  action: BondAction,
  outputs: List<Output>,
  mint: assets.Assets,
) -> Bool {
  let tx =
    Transaction {
      ..transaction.placeholder,
      inputs: [seed_input(52)],
      reference_inputs: [record_input(), ..fx.references(fx.control(), fx.terms())],
      outputs: outputs,
      mint: mint,
      extra_signatories: signers,
    }
      |> fx.valid(now, now + 1_000)
  bond_admin.withdraw(fx.a, action, Script(admin), tx)
}

fn create_vault(
  signers: List<ByteArray>,
  name: AssetName,
  cnt_policy: PolicyId,
  extra: Int,
) -> Bool {
  as_issuer(
    signers,
    CreateVault { bond: bond(), seed: fx.oref(52) },
    [vault_output(name, cnt_policy, extra)],
    assets.from_asset(vault_nft, name, 1),
  )
}

test the_team_creates_a_vault() {
  create_vault([alice], seed_name(fx.oref(52)), coupons, 0)
}

test only_the_team_creates_a_vault() fail {
  create_vault([mallory], seed_name(fx.oref(52)), coupons, 0)
}

test a_vault_is_named_from_its_seed() fail {
  create_vault([alice], "vault-1", coupons, 0)
}

test a_vault_honours_only_the_bonds_coupons() fail {
  create_vault([alice], seed_name(fx.oref(52)), mallory, 0)
}

test a_vault_holds_only_ada_and_its_nft() fail {
  create_vault([alice], seed_name(fx.oref(52)), coupons, 1)
}

test the_team_registers_the_bond() {
  as_issuer(
    [alice],
    Register { bond: bond() },
    [],
    assets.from_asset(registry, "node", 1),
  )
}

test registering_creates_no_vault() fail {
  as_issuer(
    [alice],
    Register { bond: bond() },
    [vault_output(seed_name(fx.oref(52)), mallory, 0)],
    assets.from_asset(registry, "node", 1)
      |> assets.add(vault_nft, seed_name(fx.oref(52)), 1),
  )
}

test a_trigger_registers_nothing() fail {
  as_issuer(
    [alice],
    Trigger { bond: bond() },
    [],
    assets.from_asset(registry, "node", 1),
  )
}

fn open(signers: List<ByteArray>) -> Bool {
  let tx =
    Transaction {
      ..transaction.placeholder,
      inputs: [seed_input(50)],
      reference_inputs: fx.references(fx.control(), fx.terms()),
      outputs: [record_input().output],
      mint: assets.from_asset(admin, bond(), 1),
      extra_signatories: signers,
    }
      |> fx.valid(now, now + 1_000)
  bond_admin.mint(fx.a, Open { seed: fx.oref(50) }, admin, tx)
}

test the_team_opens_a_bond() {
  open([alice])
}

test only_the_team_opens_a_bond() fail {
  open([mallory])
}
