#!/usr/bin/env python3
"""Phase 4a — reorder PropertyForm accordion sections into the six-job sequence.

Old order: primary > automation > fees > (dispute/sale) > rental > media
New order: primary > fees > rental > automation > media > dispute/sale (contextual)

Pure line-based move, no content changes (chips/renames happen in a follow-up edit).
Prints the resulting order markers for verification.
"""
from pathlib import Path

P = Path(__file__).resolve().parents[1] / 'src' / 'components' / 'forms' / 'PropertyForm.tsx'
lines = P.read_text().split('\n')


def find(pred, start=0):
    for i in range(start, len(lines)):
        if pred(lines[i]):
            return i
    raise SystemExit(f'marker not found after line {start}')


i_am_start = find(lambda l: l.strip() == '{/* --- Automation Settings --- */}')
i_fees_start = find(lambda l: l.strip() == '{/* --- Minimum Vend / Estate Fees --- */}', i_am_start)
i_am_end = find(lambda l: l.strip() == '</AccordionSection>', i_am_start)
assert i_am_end < i_fees_start, 'automation close before fees start'

i_ds_start = find(lambda l: l.strip() == '{/* --- Conditional Sections --- */}', i_fees_start)
i_rental_start = find(lambda l: l.strip().startswith('{/* 3. Rental Details'), i_ds_start)
i_ds_end = i_rental_start  # exclusive

i_media_start = find(lambda l: l.strip() == '{/* Image Upload Section */}', i_rental_start)
i_rental_end = i_media_start  # exclusive

i_media_end = find(lambda l: l.strip() == '</AccordionSection>', i_media_start)


def trim(seg):
    while seg and seg[-1].strip() == '':
        seg.pop()
    while seg and seg[0].strip() == '':
        seg.pop(0)
    return seg


seg_head = lines[:i_am_start]                      # through amenities comment
seg_autom = trim(lines[i_am_start:i_fees_start])   # automation block
seg_fees = trim(lines[i_fees_start:i_ds_start])    # fees block
seg_ds = trim(lines[i_ds_start:i_ds_end])          # conditional comment + dispute + sale
seg_rental = trim(lines[i_rental_start:i_rental_end])  # rental block
seg_media = trim(lines[i_media_start:i_media_end + 1])  # media block
tail = lines[i_media_end + 1:]

out = seg_head + [''] + seg_fees + [''] + seg_rental + [''] + seg_autom + [''] + seg_media + [''] + seg_ds + [''] + trim(tail[:])
# tail already starts right after media close in the ORIGINAL file (container close etc.) —
# but trim(tail) would eat leading blanks only; the original had one blank line between
# media close and container close; the ['']  above provides it.

new_text = '\n'.join(out)
P.write_text(new_text)

# Verification printout: order of the section markers in the new file
markers = ['id="primary"', 'id="fees"', 'id="rental"', 'id="automation"', 'id="media"', 'Dispute Details', 'isSale && (']
pos = []
for m in markers:
    idx = new_text.find(m)
    pos.append((m, idx))
    print(f'{m}: {idx}')
order_ok = all(pos[i][1] < pos[i + 1][1] for i in range(len(pos) - 1) if pos[i][1] >= 0 and pos[i + 1][1] >= 0)
print('ORDER OK' if order_ok else 'ORDER BROKEN')
