# Restore pre-draft Ready controls and mode selection presentation

Author: Makichika

## Confirmed findings

The frontend payloads match the existing public repository byte-for-byte.

## What the patch does

Preserves the published pre-draft Ready button, mode names/artwork and scrolling changes. The native cached player-list fix is reviewed separately.

## Interpretation

This transfers the existing behavior rather than redesigning the draft or server browser.

## Not established / limitations

JavaScript syntax and payload hashes are checked. Fresh rendered-client validation remains pending. Text payloads are tracked directly in data/ as prescribed by the patching documentation; there is no binary recipe for this change.

## Held back: Eye Assault

The PR also adds an `eyeassault` mode: a menu entry (hard-coded English
label, no artwork), a drafting header case, and a ship-selection guard that
calls `DataStore.isEyeAssaultDraft()` when a ship has `eyeAssaultOnly`.
Neither of those exists in the stock client, and the source package's notes
only say that the separate "Eye Assault gameplay package" is not included;
they never say what the mode is. Those lines are left out here until the
author explains the mode, and are kept as a separate change for a later PR.

The Charon and Christmas mode entries stay: the source notes document them
(shown with Conquest artwork, offered by a compatible server), and this
branch carries those events.
