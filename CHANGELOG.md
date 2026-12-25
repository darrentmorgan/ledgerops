# Changelog

## Unreleased

- Report commands keep every provider column, including comparative
  `--periods` amounts, section and summary rows, and zero values. `--csv` and
  `--toon` write one complete document to stdout with no report title; the
  title and date print only in table output. `--json` still returns the raw
  report, and a missing report now fails instead of printing nothing.
- Mutation payloads are checked before preview and refused with zero dispatch
  when an amount or quantity is not finite (including `Infinity` and JSON
  exponent overflow) or a date is not a real calendar date. `--file` payloads
  must also carry the resource's minimum relationships: a contact for invoice,
  quote, credit-note and bank-transaction creates; a credit-note `type`; a bank
  account for bank transactions; an account and an invoice, credit note,
  prepayment or overpayment for payments; a description or `itemCode` on each
  line; and an amount with an account on each non-blank journal line. Other
  fields the SDK knows still pass through unchanged.
- **Changed promise:** a `--file` name the SDK does not know is now refused before
  preview, at any depth. This file used to say other fields "pass through
  unchanged", but such names (`currency`, `exchangeRate`, `taxtype`, `email`,
  `phone`) never reached Xero: they were dropped and the command exited 0. The
  refusal names each one and suggests the right name when one is close. Files that carry extra notes
  or misspelled names must be corrected.
- `--file` updates of invoices, quotes, credit notes and bank transactions now
  accept `contactId`, and bank transactions accept `bankAccountId`, as creates
  already did. Updates used to drop them. An ID given twice is refused: as
  a shorthand beside its nested object, or in two spellings that disagree.
- Data flags beside `--file`, such as `--reference` or `--date`, are now refused.
  They used to be ignored.

## 0.1.0: ledgerops becomes the primary command

- The package installs the single `ledgerops` executable.
- Config discovery reads the historical `~/.config/xero-command-line`
  directory and prefers `~/.config/ledgerops` once it exists. Existing users
  keep their profiles. Legacy tokens without OAuth client binding require a fresh
  login; changing or removing a profile invalidates its cached tokens.
- Gated commands use preview-by-default execution semantics:
  `invoices create` and `payments create` print a preview and make zero API
  calls without `--execute`; `--execute` dispatches exactly one mutation;
  `--yes` only answers an interactive confirmation, presented only when output
  is human-readable and both stdin and stdout are terminals, while piped,
  non-TTY, and `--json` use of `--execute` dispatch once without prompting.
  All 20 direct mutations now use the gate; no immediate mutation remains.
  Invoice batches preview without dispatch and seal tenant provenance before
  execution, then use one freshly checked client for each member's mutation.
  Target planning and synthetic in-memory apply remain a separate offline model;
  explicitly live target verification and reads are API operations.
- Package identity moves to `ledgerops`; upstream attribution to
  [XeroAPI/xero-command-line](https://github.com/XeroAPI/xero-command-line)
  is preserved.
