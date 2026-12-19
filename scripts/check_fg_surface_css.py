#!/usr/bin/env python3
"""Verify the built CSS: every overridden shape must have its LAST rule
reading the dedicated fg/surface variable (cascade-winner check)."""
import re, sys, glob

css_files = glob.glob('/home/z/my-project/repo/dist/assets/main-*.css')
assert css_files, 'no built css found'
css = open(css_files[0], encoding='utf8').read()
print(f'file: {css_files[0]}  len={len(css)}')

FG_WHITE = [
    r'\.text-white(?!\w)',
    r'\.\\!text-white',
    r'\.text-white\\/40', r'\.text-white\\/50', r'\.text-white\\/60', r'\.text-white\\/70',
    r'\.text-white\\/80', r'\.text-white\\/85', r'\.text-white\\/90',
    r'\.hover\\:text-white:hover', r'\.focus\\:text-white:focus',
    r'\.group\[open\] \.group-open\\:text-white', r'\.group:hover \.group-hover\\:text-white',
    r'\.dark\\:text-white:is\(\.dark \*\)', r'\.dark\\:text-white\\/80:is\(\.dark \*\)',
    r'\.dark\\:hover\\:text-white:hover:is\(\.dark \*\)',
    r'\.placeholder\\:text-white\\/40::placeholder', r'\.placeholder\\:text-white\\/40::-moz-placeholder',
]
SURFACE_BLACK = [
    r'\.bg-black(?![\w\\/])',
    r'\.bg-black\\/5(?!\d)', r'\.bg-black\\/20', r'\.bg-black\\/25', r'\.bg-black\\/30', r'\.bg-black\\/40',
    r'\.bg-black\\/50', r'\.bg-black\\/60', r'\.bg-black\\/70', r'\.bg-black\\/80', r'\.bg-black\\/90',
    r'\.hover\\:bg-black:hover',
    r'\.dark\\:bg-black(?![\w\\/]):is\(\.dark \*\)', r'\.dark\\:bg-black\\/20:is\(\.dark \*\)',
    r'\.dark\\:bg-black\\/30:is\(\.dark \*\)', r'\.dark\\:bg-black\\/50:is\(\.dark \*\)',
    r'\.dark\\:bg-black\\/70:is\(\.dark \*\)',
]
FG_BLACK = [r'\.text-black(?!\w)']

failures = []
def check(patterns, expected, label):
    print(f'--- {label} ---')
    for p in patterns:
        # allow the minifier to have merged the selector into a group
        # (".a,.b{...}") — find every occurrence and inspect the RULE it
        # belongs to (from the nearest '{' to its matching '}'), then take
        # the last occurrence as the cascade winner.
        ms = list(re.finditer(p, css))
        if not ms:
            failures.append(f'{p}: MISSING'); print(f'  MISSING  {p}'); continue
        decl = None
        for m in ms:
            brace = css.find('{', m.end())
            close = css.find('}', brace)
            if brace == -1 or close == -1: continue
            # the rule body the selector participates in
            cand = css[brace:close + 1]
            decl = cand  # last occurrence wins
        ok = decl and f'var(--color-{expected})' in decl
        bad_raw = expected == 'fg-white' and decl and 'var(--color-white)/' in decl
        status = 'OK ' if ok and not bad_raw else 'FAIL'
        if status == 'FAIL':
            failures.append(f'{p}: last rule reads wrong var: {decl[:120]}')
        print(f'  {status}  {p:55s} occurrences={len(ms)}  last={decl[:90] if decl else "none"}')

check(FG_WHITE, 'fg-white', 'text-white family → --color-fg-white')
check(SURFACE_BLACK, 'surface-black', 'bg-black family → --color-surface-black')
check(FG_BLACK, 'fg-black', 'text-black → --color-fg-black')

# surface sanity: bg-white generated rule must still read --color-white
m = re.search(r'(?<![-\w])\.bg-white\{([^{}]*)\}', css)
assert m, '.bg-white generated rule missing'
ok = 'var(--color-white)' in m.group(1)
print(f'--- surface sanity ---\n  {"OK " if ok else "FAIL"}  .bg-white still reads var(--color-white): {m.group(1)[:90]}')
if not ok: failures.append('.bg-white no longer reads the surface var')

# dark remap intact
m2 = re.search(r'\.dark\{[^}]*--color-white:\s*39 39 42', css)
print(f'  {"OK " if m2 else "FAIL"}  .dark keeps --color-white: 39 39 42')
if not m2: failures.append('.dark surface remap missing')

print()
if failures:
    print('FAILURES:')
    for f in failures: print(' -', f)
    sys.exit(1)
print('ALL CASCADE CHECKS PASSED')
