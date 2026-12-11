//// Who approves: the team (the signers record's threshold, plus a won vote in
//// Community mode), shared by every script that acts for the account.

use aiken/collection/list
use aiken/collection/pairs
use cardano/address.{Script}
use cardano/assets.{PolicyId}
use cardano/transaction.{InlineDatum, Transaction}
use contracts_library/settings/types.{SettingsDatum} as settings_types
use contracts_library/smart_wallet/types.{WalletConfig} as wallet_types
use yakusoku/read.{must}
use yakusoku/records.{Community, Parts, Terms, settings_token, terms_valid}

/// `dao_execute` ran in this transaction (a vote was won).
pub fn vote_won(self: Transaction, terms: Terms) -> Bool {
  when terms.mode is {
    Community { dao_execute } ->
      pairs.has_key(self.withdrawals, Script(dao_execute))
    _ -> True
  }
}

/// The signers' threshold approves (and, in Community mode, a won vote).
pub fn team_approves(self: Transaction, a: PolicyId) -> Bool {
  let control = read.control(self, a)
  let terms = read.terms(self, control.parts)
  and {
    read.team_signed(self, control.parts)?,
    must(vote_won(self, terms), @"not voted"),
    must(proposals_well_formed(self, control.parts, terms), @"malformed change"),
  }
}

/// Every change proposed in this transaction to the signers or terms record
/// is one the account can live with: distinct members and a reachable
/// threshold; terms that parse, and a treasury-funded account stays one.
fn proposals_well_formed(self: Transaction, parts: Parts, terms: Terms) -> Bool {
  list.all(
    self.outputs,
    fn(output) {
      if assets.quantity_of(output.value, parts.signers, settings_token) == 1 {
        expect InlineDatum(raw) = output.datum
        expect settings: SettingsDatum = raw
        when settings.next is {
          Some(next) -> {
            expect config: WalletConfig = next
            let n = list.length(list.unique(config.members))
            n == list.length(config.members) && config.threshold > 0 && config.threshold <= n
          }
          None -> True
        }
      } else if assets.quantity_of(output.value, parts.terms, settings_token) == 1 {
        expect InlineDatum(raw) = output.datum
        expect settings: SettingsDatum = raw
        when settings.next is {
          Some(next) -> {
            expect next_terms: Terms = next
            next_terms.treasury_funded == terms.treasury_funded && terms_valid(
              next_terms,
            )
          }
          None -> True
        }
      } else {
        True
      }
    },
  )
}
