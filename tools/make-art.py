#!/usr/bin/env python3
"""Generates docs/images/banner.svg and social-preview.svg (+ png via inkscape if installed)."""
import os, shutil, subprocess
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'images')
ROWS = [  # (row, [(width_u, legend)]) — the 61-key ANSI layout of the DK61SE; None = gap of that many units
    [(1, 'Esc')] + [(1, c) for c in '1234567890-='] + [(2, 'Bksp')],
    [(1.5, 'Tab')] + [(1, c) for c in 'QWERTYUIOP[]'] + [(1.5, '\\')],
    [(1.75, 'Caps')] + [(1, c) for c in "ASDFGHJKL;'"] + [(2.25, 'Enter')],
    [(2.25, 'Shift')] + [(1, c) for c in 'ZXCVBNM,.'] + [(1, '/')] + [(2.75, 'Shift')],
    [(1.25, 'Ctrl'), (1.25, 'Win'), (1.25, 'Alt'), (6.25, ''), (1.25, 'Alt'), (1.25, 'Menu'), (1.25, 'Ctrl'), (1.25, 'Fn')],
]
HOT = {(3, 10): '↑', (4, 4): '←', (4, 5): '↓', (4, 6): '→'}   # (row, index) of the four arrow keys

def keyboard(x0, y0, u, hot=True):
    g = []
    for r, row in enumerate(ROWS):
        x = x0
        for i, (w, label) in enumerate(row):
            hotkey = hot and (r, i) in HOT
            fill = '#1f5fae' if hotkey else ('#232833' if label != 'Fn' else '#1a1d23')
            stroke = '#4da3ff' if hotkey else '#3a4152'
            g.append(f'<rect x="{x:.1f}" y="{y0 + r * u:.1f}" width="{w * u - 6:.1f}" height="{u - 6:.1f}" rx="{u * .14:.1f}" fill="{fill}" stroke="{stroke}" stroke-width="{2 if hotkey else 1.2}"/>')
            t = HOT[(r, i)] if hotkey else label
            if t and (w <= 2.75):
                size = u * (.5 if hotkey else .3)
                g.append(f'<text x="{x + (w * u - 6) / 2:.1f}" y="{y0 + r * u + (u - 6) / 2 + size * .35:.1f}" text-anchor="middle" font-size="{size:.0f}" fill="{"#fff" if hotkey else "#8b93a1"}" font-family="DejaVu Sans, Noto Sans, sans-serif" font-weight="{700 if hotkey else 500}">{t}</text>')
            x += w * u
    return '\n'.join(g)

DEFS = '''<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#14161a"/><stop offset="1" stop-color="#1b2433"/></linearGradient>
<radialGradient id="glow" cx=".78" cy=".85" r=".6"><stop offset="0" stop-color="#4da3ff" stop-opacity=".22"/><stop offset="1" stop-color="#4da3ff" stop-opacity="0"/></radialGradient></defs>'''
F = 'font-family="DejaVu Sans, Noto Sans, sans-serif"'

def card(w, h, big):
    if big:
        body = f'''<text x="80" y="150" font-size="84" font-weight="800" fill="#e6e8eb" {F}>DK61SE <tspan fill="#4da3ff">Keymap Editor</tspan></text>
<text x="82" y="212" font-size="34" fill="#c3c8d0" {F}>Arrows on the base layer. Fn layer fully editable.</text>
<text x="82" y="258" font-size="34" fill="#c3c8d0" {F}>Read, edit and flash from your browser.</text>
<text x="82" y="304" font-size="24" fill="#8b93a1" {F}>Reverse-engineered Sinowealth firmware · no QMK port needed · Linux-ready</text>
{keyboard((w - 15 * 54) / 2, 346, 54)}'''
    else:
        body = f'''<text x="48" y="124" font-size="44" font-weight="800" fill="#e6e8eb" {F}>DK61SE <tspan fill="#4da3ff">Keymap Editor</tspan></text>
<text x="50" y="170" font-size="21" fill="#c3c8d0" {F}>Arrows on the base layer · Fn layer fully editable</text>
<text x="50" y="204" font-size="21" fill="#c3c8d0" {F}>Read, edit and flash from your browser</text>
<text x="50" y="248" font-size="16" fill="#8b93a1" {F}>Reverse-engineered Sinowealth firmware · no QMK port needed</text>
{keyboard(w - 15 * 32 - 28, 76, 32)}'''
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{DEFS}<rect width="{w}" height="{h}" fill="url(#bg)"/><rect width="{w}" height="{h}" fill="url(#glow)"/>{body}</svg>\n'

os.makedirs(OUT, exist_ok=True)
open(os.path.join(OUT, 'banner.svg'), 'w').write(card(1280, 320, False))
open(os.path.join(OUT, 'social-preview.svg'), 'w').write(card(1280, 640, True))
ink = shutil.which('inkscape')
if ink:
    subprocess.run([ink, os.path.join(OUT, 'social-preview.svg'), '-o', os.path.join(OUT, 'social-preview.png'), '-w', '1280'], check=True, capture_output=True)
    os.remove(os.path.join(OUT, 'social-preview.svg'))
    print('wrote banner.svg and social-preview.png')
else:
    print('inkscape not found: kept social-preview.svg')
