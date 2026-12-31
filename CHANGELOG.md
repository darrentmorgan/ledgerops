# Changelog

## Unreleased

- A write that gets no clear answer from Xero (a dropped connection, a timeout, a
  5xx or a reply cut short) now says `MAY BE SAVED`, names the command that looks,
  and exits 3. It used to print only `Xero API error` and exit 2 (1 in TOON output),
  so a script could send it twice. With `--json`, stdout is `null`. Refusals (4xx)
  keep their message and exit code, and a connection that never opened says nothing
  was sent.
- An answer from Xero that cannot be verified still says `UNCERTAIN`, but now names the
  command that looks and exits 3 instead of 1, so it no longer shares a code with a refusal.
- `invoices batch` exits 0 only when every invoice is confirmed and the closing
  receipt is saved. An unfinished run used to exit 0; it now exits 3 if any invoice
  is or may be saved and 1 if none can be, and says how many were confirmed.
- `invoices batch` refuses a row that looks like a secret (such as `Basic ...`) before
  preview. It used to stop part way through the run.
- A reader that closes the pipe early, such as `schema --json | head -1`, no longer
  makes the CLI exit 13. The command ends with its own exit code.
- Report commands keep every provider column, including comparative
  `--periods` amounts, section and summary rows, and zero values. `--csv` and
  `--toon` write one complete document to stdout with no report title; the
  title and date print only in table output. `--json` still returns the raw
  report, and a missing report now fails instead of printing nothing.
- `credit-notes create` from flags now needs `--type ACCRECCREDIT` (you credit a
  customer) or `--type ACCPAYCREDIT` (a supplier credits you), and refuses without
  it. It used to make every credit note a supplier credit without saying so. To keep
  the old behaviour, add `--type ACCPAYCREDIT`. With `--file`, the type stays in the
  file.
- `credit-notes create` prints the "View in Xero" link only for a supplier credit.
  The link opens the supplier credit page, so it was wrong for a customer credit.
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
  already did. Updates used to drop them. An ID given twice is refused when
  the two do not agree.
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
