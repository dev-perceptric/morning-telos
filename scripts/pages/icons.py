"""The line icon of each industry and company size, drawn on a 24 by 24 grid."""

PATHS = {
    'clinics': '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
    'home-services': '<path d="M3 11l9-7 9 7"/><path d="M5 9.5V20h14V9.5"/><path d="M10 20v-6h4v6"/>',
    'real-estate': '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/>',
    'law-firms': '<path d="M12 3v18M7 21h10M5 7h14"/><path d="M2 14l3-7 3 7a3 3 0 01-6 0zM16 14l3-7 3 7a3 3 0 01-6 0z"/>',
    'ecommerce': '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
    'accounting': '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
    'fitness': '<path d="M6 7v10M3 9.5v5M18 7v10M21 9.5v5M6 12h12"/>',
    'logistics': '<path d="M3 6h11v10H3zM14 9h4l3 3v4h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
    'agencies': '<path d="M3 10v4h3l7 4V6l-7 4z"/><path d="M17 9a4 4 0 010 6M7 14l1 5h2"/>',
    'saas': '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M10 12.5l-2 2 2 2M14 12.5l2 2-2 2"/>',
    'insurance': '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    'recruiting': '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M19 8v6M16 11h6"/>',
    'fintech': '<path d="M3 9l9-5 9 5"/><path d="M5 9v8M10 9v8M14 9v8M19 9v8M3 20h18"/>',
    'consulting': '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
    'venture-capital': '<path d="M4 18l5-6 4 3 7-9"/><path d="M15 6h5v5"/>',
    'media': '<path d="M4 5h13v14H6a2 2 0 0 1-2-2z"/><path d="M17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5"/>',
    'manufacturing': '<path d="M3 20V10l6 4v-4l6 4V5h6v15z"/><path d="M8 17h.01M13 17h.01M18 17h.01"/>',
    'education': '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 3 9 3 12 0v-5M22 9v6"/>',
    'hospitality': '<path d="M3 18v-6a6 6 0 0 1 18 0v6M2 18h20M12 6V4M10 4h4"/>',
    'nonprofits': '<path d="M12 20S4 15 4 9a4 4 0 0 1 8-1.5A4 4 0 0 1 20 9c0 6-8 11-8 11z"/>',
    'startups': '<path d="M12 3c4 2 6 6 5 11l-3 3h-4l-3-3C6 9 8 5 12 3z"/><circle cx="12" cy="10" r="1.8"/><path d="M10 17v4M14 17v4"/>',
    'small-business': '<path d="M4 10v10h16V10M3 10l2-6h14l2 6zM9 20v-5h6v5"/>',
    'mid-size': '<path d="M4 21V5h9v16M13 10h7v11M2 21h20M7 9h3M7 13h3M7 17h3M16 14h1M16 17h1"/>',
}


def icon(key):
    return f'<svg class="dd-ic" viewBox="0 0 24 24" aria-hidden="true">{PATHS[key]}</svg>'
