/**
 * Task 2-c — contacts import utils rebuild.
 *
 * Covers parseCsvContacts (RFC-4180-ish), parseVCardContacts (2.1/3.0/4.0
 * tolerant), normalisePhonePreserveOriginal (cross-checked against the
 * ngPhone client twin), isValidEmail, autoMapColumns, mapRowsToDrafts,
 * detectDuplicates, draftsToCsv/draftsToVCard round trips, the sample CSV
 * template and buildImportReport.
 */
import { describe, it, expect } from 'vitest';
import {
  parseCsvContacts,
  parseVCardContacts,
  autoMapColumns,
  mapRowsToDrafts,
  normalisePhonePreserveOriginal,
  isValidEmail,
  detectDuplicates,
  draftsToCsv,
  draftsToVCard,
  CONTACTS_CSV_TEMPLATE,
  buildImportReport,
  type ContactDraft,
} from '../../src/utils/contactsImport';
import { normaliseNgPhone } from '../../src/utils/ngPhone';

// ─── CSV ─────────────────────────────────────────────────────────────────────

describe('parseCsvContacts', () => {
  it('handles quoted commas, escaped quotes and mixed CRLF/LF endings', () => {
    const csv = 'Name,Note\r\n"Obi, Ada","said ""hi"" to me"\r\nTunde,"multi\nline"';
    const parsed = parseCsvContacts(csv);
    expect(parsed.issues).toEqual([]);
    expect(parsed.headers).toEqual(['Name', 'Note']);
    expect(parsed.rows[0]).toEqual({ Name: 'Obi, Ada', Note: 'said "hi" to me' });
    expect(parsed.rows[1]).toEqual({ Name: 'Tunde', Note: 'multi\nline' });
  });

  it('keeps CRLF inside a quoted field intact', () => {
    const parsed = parseCsvContacts('Name,Note\r\nAda,"line1\r\nline2"');
    expect(parsed.rows[0].Note).toBe('line1\r\nline2');
  });

  it('skips interior and trailing fully-empty rows', () => {
    const parsed = parseCsvContacts(
      'Name,Email\nAda,ada@x.com\n\n,,\n   \nTunde,tunde@x.com\n\n',
    );
    expect(parsed.issues).toEqual([]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].Name).toBe('Ada');
    expect(parsed.rows[1].Name).toBe('Tunde');
  });

  it('trims header whitespace but keeps data cells verbatim', () => {
    const parsed = parseCsvContacts('  Name ,  Email \nAda, ada@x.com');
    expect(parsed.headers).toEqual(['Name', 'Email']);
    expect(parsed.rows[0].Name).toBe('Ada');
    expect(parsed.rows[0].Email).toBe(' ada@x.com');
  });

  it('reports rows with extra columns and unterminated quotes', () => {
    const parsed = parseCsvContacts('Name,Email\nA,a@x.com,extra\n');
    expect(parsed.issues).toHaveLength(1);
    expect(parsed.issues[0]).toContain('Row 2');
    expect(parsed.rows[0]).toEqual({ Name: 'A', Email: 'a@x.com' });

    const bad = parseCsvContacts('Name\n"unterminated');
    expect(bad.issues.some((i) => i.toLowerCase().includes('unterminated'))).toBe(true);
  });
});

// ─── vCard ───────────────────────────────────────────────────────────────────

describe('parseVCardContacts', () => {
  const FULL_CARD = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'N:Balogun;Adaeze;Ngozi;Mrs;',
    'FN:Mrs Adaeze Balogun',
    'ORG:Sample Estates & Lettings;Lettings Team',
    'TITLE:Lead Tenant',
    'TEL;TYPE=CELL:+234 801 234 5678',
    'TEL;TYPE=WORK:0802 345 6789',
    'EMAIL;TYPE=INTERNET:adaeze@example.com',
    'EMAIL:adaeze.work@example.com',
    'ADR;TYPE=HOME:;;12 Marina Street;Lagos Island;Lagos;101001;Nigeria',
    'NOTE:Met at the Lekki office',
    'URL:https://example.com/adaeze',
    'END:VCARD',
    '',
  ].join('\r\n');

  it('parses a full 3.0 card: FN, N, ORG, TITLE, TEL/EMAIL order, ADR, NOTE, URL', () => {
    const { drafts, issues } = parseVCardContacts(FULL_CARD);
    expect(issues).toEqual([]);
    expect(drafts).toHaveLength(1);
    const d = drafts[0];
    expect(d.fullName).toBe('Mrs Adaeze Balogun'); // FN preferred over N
    expect(d.firstName).toBe('Adaeze');
    expect(d.lastName).toBe('Balogun');
    expect(d.organization).toBe('Sample Estates & Lettings');
    expect(d.title).toBe('Lead Tenant');
    expect(d.phones).toEqual([
      { original: '+234 801 234 5678', normalized: '2348012345678' },
      { original: '0802 345 6789', normalized: '2348023456789' },
    ]);
    expect(d.emails).toEqual(['adaeze@example.com', 'adaeze.work@example.com']);
    expect(d.address).toBe('12 Marina Street, Lagos Island, Lagos, 101001, Nigeria');
    expect(d.note).toBe('Met at the Lekki office');
    expect(d.url).toBe('https://example.com/adaeze');
    expect(d.issues).toEqual([]);
  });

  it('falls back to N decomposition when FN is missing (2.1 bare TEL params work)', () => {
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:2.1',
      'N:Balogun;Adaeze;;;',
      'TEL;CELL;VOICE:08012345678',
      'END:VCARD',
      '',
    ].join('\r\n');
    const { drafts, issues } = parseVCardContacts(vcf);
    expect(issues).toEqual([]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].fullName).toBe('Adaeze Balogun');
    expect(drafts[0].firstName).toBe('Adaeze');
    expect(drafts[0].lastName).toBe('Balogun');
    expect(drafts[0].phones).toEqual([
      { original: '08012345678', normalized: '2348012345678' },
    ]);
  });

  it('unfolds folded lines (CRLF followed by a space/tab continues the previous line)', () => {
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Folded Note Person',
      // RFC 2425 §5.8.1: the CRLF + single whitespace is the fold marker and
      // is consumed on unfold. Fixed-width writers (Apple/Google) fold
      // mid-word exactly like this, so 'fold\r\n ed' must restore 'folded'.
      'NOTE:This note is intentionally long so it gets fold\r\n ed across two physical lines',
      'END:VCARD',
      '',
    ].join('\r\n');
    const { drafts } = parseVCardContacts(vcf);
    expect(drafts[0].note).toBe(
      'This note is intentionally long so it gets folded across two physical lines',
    );

    // Bare-LF files and tab continuations are tolerated as well.
    const lfVcf = 'BEGIN:VCARD\nFN:LF Fold\nNOTE:split\n\tacross\nEND:VCARD\n';
    const { drafts: lfDrafts } = parseVCardContacts(lfVcf);
    expect(lfDrafts[0].note).toBe('splitacross');
  });

  it('skips blank cards but keeps neighbouring real cards', () => {
    const vcf = [
      'BEGIN:VCARD',
      'VERSION:2.1',
      'END:VCARD',
      'BEGIN:VCARD',
      'FN:Real Person',
      'END:VCARD',
      '',
    ].join('\r\n');
    const { drafts } = parseVCardContacts(vcf);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].fullName).toBe('Real Person');
  });

  it('flags invalid emails and unrecognisable phones with issues', () => {
    const vcf = [
      'BEGIN:VCARD',
      'FN:Bad Contact',
      'EMAIL:not-an-email',
      'TEL:abc',
      'END:VCARD',
      '',
    ].join('\r\n');
    const { drafts } = parseVCardContacts(vcf);
    expect(drafts[0].emails).toEqual([]);
    expect(drafts[0].phones).toEqual([{ original: 'abc', normalized: '' }]);
    expect(drafts[0].issues).toContain('Invalid email: not-an-email');
    expect(drafts[0].issues).toContain('Unrecognised phone: abc');
  });

  it('flags a missing name and still accepts tel: URI values', () => {
    const vcf = ['BEGIN:VCARD', 'TEL:tel:08012345678', 'END:VCARD', ''].join('\r\n');
    const { drafts } = parseVCardContacts(vcf);
    expect(drafts[0].fullName).toBe('');
    expect(drafts[0].issues).toContain('Missing name');
    expect(drafts[0].phones[0].normalized).toBe('2348012345678');
  });

  it('recovers an unterminated card at end of file', () => {
    const vcf = ['BEGIN:VCARD', 'FN:Open Card', 'TEL:08012345678'].join('\r\n');
    const { drafts, issues } = parseVCardContacts(vcf);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].fullName).toBe('Open Card');
    expect(issues.some((i) => i.includes('never closed'))).toBe(true);
  });
});

// ─── Phone normalisation ─────────────────────────────────────────────────────

describe('normalisePhonePreserveOriginal', () => {
  const NG_CASES = [
    '+2348012345678',
    '08012345678',
    '2348012345678',
    '0234 801 234 5678',
    '002348012345678',
    '0 801 234 5678',
  ];

  it('normalises every Nigerian shape to 2348012345678 with the original preserved verbatim', () => {
    for (const raw of NG_CASES) {
      const res = normalisePhonePreserveOriginal(raw);
      expect(res.original).toBe(raw);
      expect(res.normalized).toBe('2348012345678');
    }
  });

  it('keeps non-Nigerian international numbers as digits', () => {
    const res = normalisePhonePreserveOriginal('+442071234567');
    expect(res.original).toBe('+442071234567');
    expect(res.normalized).toBe('442071234567');
  });

  it('returns empty normalized for unrecognisable input', () => {
    const res = normalisePhonePreserveOriginal('abc');
    expect(res).toEqual({ original: 'abc', normalized: '' });
  });

  it('uses the generic fallback for a bare 10-digit non-zero-leading number', () => {
    expect(normalisePhonePreserveOriginal('1234567890').normalized).toBe('2341234567890');
  });

  it('agrees with the normaliseNgPhone client twin on every delegated shape', () => {
    for (const raw of [...NG_CASES, '+442071234567', 'abc']) {
      expect(normalisePhonePreserveOriginal(raw).normalized).toBe(normaliseNgPhone(raw));
    }
  });
});

// ─── Email validation ────────────────────────────────────────────────────────

describe('isValidEmail', () => {
  it('accepts pragmatic addresses', () => {
    expect(isValidEmail('adaeze@example.com')).toBe(true);
    expect(isValidEmail('first.last+tag@sub.example.co.uk')).toBe(true);
    expect(isValidEmail('A_B%c@d.io')).toBe(true);
    expect(isValidEmail('  adaeze@example.com  ')).toBe(true);
  });

  it('rejects malformed addresses', () => {
    for (const bad of [
      '',
      'no-at-symbol',
      'a@b',
      '.dot@example.com',
      'dot.@example.com',
      'double..dot@example.com',
      'a@@b.com',
      'two@at@example.com',
      'a b@example.com',
      'a@.example.com',
      'a@example..com',
      'a@-example.com',
      'a@example.com.',
      'a@x.c',
      '@example.com',
      'a@',
    ]) {
      expect(isValidEmail(bad)).toBe(false);
    }
  });
});

// ─── Column auto-mapping ─────────────────────────────────────────────────────

describe('autoMapColumns', () => {
  it('maps the standard atrium-style headers', () => {
    expect(
      autoMapColumns([
        'Full Name',
        'First Name',
        'Last Name',
        'Organization',
        'Job Title',
        'Email',
        'E-mail 2',
        'Phone',
        'Mobile Phone',
        'Home Address',
        'Notes',
      ]),
    ).toEqual({
      fullName: 'Full Name',
      firstName: 'First Name',
      lastName: 'Last Name',
      organization: 'Organization',
      title: 'Job Title',
      email: 'Email',
      email2: 'E-mail 2',
      phone: 'Phone',
      phone2: 'Mobile Phone',
      address: 'Home Address',
      note: 'Notes',
    });
  });

  it('maps Google-Contacts-style headers, never the Label/Type metadata columns', () => {
    const mapping = autoMapColumns([
      'Name',
      'Given Name',
      'Family Name',
      'E-mail 1 - Value',
      'E-mail 1 - Label',
      'Phone 1 - Value',
      'Phone 1 - Type',
    ]);
    expect(mapping.fullName).toBe('Name');
    expect(mapping.firstName).toBe('Given Name');
    expect(mapping.lastName).toBe('Family Name');
    expect(mapping.email).toBe('E-mail 1 - Value');
    expect(mapping.email).not.toBe('E-mail 1 - Label');
    expect(mapping.phone).toBe('Phone 1 - Value');
    expect(mapping.phone).not.toBe('Phone 1 - Type');
    expect(mapping.email2).toBeUndefined();
    expect(mapping.phone2).toBeUndefined();
  });

  it('disambiguates Surname/Given Name and returns {} when nothing matches', () => {
    expect(autoMapColumns(['Surname', 'Given Name'])).toEqual({
      firstName: 'Given Name',
      lastName: 'Surname',
    });
    expect(autoMapColumns(['Foo', 'Bar'])).toEqual({});
  });
});

// ─── Row mapping ─────────────────────────────────────────────────────────────

describe('mapRowsToDrafts', () => {
  it('auto-maps Google-Contacts-style headers and builds drafts', () => {
    const rows = [
      {
        Name: 'Chinedu Okafor',
        'Given Name': 'Chinedu',
        'Family Name': 'Okafor',
        'E-mail 1 - Value': 'chinedu@example.com',
        'E-mail 1 - Label': '* My Contacts',
        'Phone 1 - Value': '0803 123 4567',
        'Phone 1 - Type': 'Mobile',
      },
      {
        Name: '',
        'Given Name': '',
        'Family Name': '',
        'E-mail 1 - Value': 'bola@x.com',
        'E-mail 1 - Label': '',
        'Phone 1 - Value': '',
        'Phone 1 - Type': '',
      },
    ];
    const { drafts, issues } = mapRowsToDrafts(rows);
    expect(drafts).toHaveLength(2);
    expect(drafts[0].fullName).toBe('Chinedu Okafor');
    expect(drafts[0].emails).toEqual(['chinedu@example.com']);
    expect(drafts[0].phones).toEqual([
      { original: '0803 123 4567', normalized: '2348031234567' },
    ]);
    expect(drafts[0].issues).toEqual([]);
    expect(drafts[1].fullName).toBe('');
    expect(drafts[1].emails).toEqual(['bola@x.com']);
    expect(drafts[1].phones).toEqual([]);
    expect(drafts[1].issues).toContain('Missing name');
    expect(issues.some((i) => i.includes('Row 2: Missing name'))).toBe(true);
  });

  it('flags a missing name and falls back to the organization', () => {
    const { drafts, issues } = mapRowsToDrafts([
      { Company: 'Sample Estates', Email: 'info@sample.ng' },
    ]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].fullName).toBe('Sample Estates');
    expect(drafts[0].emails).toEqual(['info@sample.ng']);
    expect(drafts[0].issues).toContain('Missing name');
    expect(issues.some((i) => i.includes('Row 1: Missing name'))).toBe(true);
  });

  it('excludes invalid emails from the list but keeps them in the issue text', () => {
    const { drafts, issues } = mapRowsToDrafts([
      { Name: 'T', Email: 'bad-email', 'Email 2': 'ok@x.com' },
    ]);
    expect(drafts[0].emails).toEqual(['ok@x.com']);
    expect(drafts[0].issues).toContain('Invalid email: bad-email');
    expect(issues.some((i) => i.includes('Row 1: Invalid email: bad-email'))).toBe(true);
  });

  it('honours an explicit mapping', () => {
    const { drafts } = mapRowsToDrafts(
      [{ A: 'Musa Danjuma', B: '08012345678', C: 'musa@example.com' }],
      { fullName: 'A', phone: 'B', email: 'C', note: 'A' },
    );
    expect(drafts[0].fullName).toBe('Musa Danjuma');
    expect(drafts[0].phones[0].normalized).toBe('2348012345678');
    expect(drafts[0].emails).toEqual(['musa@example.com']);
    expect(drafts[0].note).toBe('Musa Danjuma');
  });

  it('skips fully empty rows without raising missing-name noise', () => {
    const { drafts, issues } = mapRowsToDrafts([
      { Name: '', Email: '', Phone: '' },
      { Name: 'Ada', Email: 'ada@x.com', Phone: '' },
      { Name: '', Email: '', Phone: '' },
    ]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].fullName).toBe('Ada');
    expect(issues).toEqual([]);
  });
});

// ─── Duplicate detection ─────────────────────────────────────────────────────

describe('detectDuplicates', () => {
  const mkDraft = (
    fullName: string,
    emails: string[],
    phones: string[],
  ): ContactDraft => ({
    sourceRow: 0,
    fullName,
    emails,
    phones: phones.map((p) => ({ original: p, normalized: p })),
    issues: [],
  });

  const existing = [
    {
      id: 'c1',
      fullName: 'Ada Obi',
      emails: ['ada@x.com', 'zina@x.com'],
      phones: [{ normalized: '2348099999999' }],
    },
    { id: 'c2', fullName: 'emeka nwos' },
  ];

  it('applies phone > email > name precedence, across the file and against existing records', () => {
    const file = [
      // Matches existing c1 on BOTH phone and email — phone wins.
      mkDraft('Ada Obi', ['ada@x.com'], ['2348099999999']),
      // Name-only match against c2 (name is the lowest tier, used last).
      mkDraft('Emeka Nwos', ['fresh@x.com'], ['2348033333333']),
      // Email match against existing c1 (no within-file email overlap).
      mkDraft('Bola Ade', ['zina@x.com'], ['2348044444444']),
      // Within-file phone duplicate of draft 2 — existingIndex set, no id.
      mkDraft('Bola Ade', ['bola@x.com'], ['2348044444444']),
    ];
    const matches = detectDuplicates(file, existing);
    expect(matches).toHaveLength(4);
    expect(matches[0]).toEqual({
      draftIndex: 0,
      existingId: 'c1',
      existingIndex: 0,
      matchOn: 'phone',
    });
    expect(matches[1]).toEqual({
      draftIndex: 1,
      existingId: 'c2',
      existingIndex: 1,
      matchOn: 'name',
    });
    expect(matches[2]).toEqual({
      draftIndex: 2,
      existingId: 'c1',
      existingIndex: 0,
      matchOn: 'email',
    });
    expect(matches[3]).toEqual({ draftIndex: 3, existingIndex: 2, matchOn: 'phone' });
    expect(matches[3].existingId).toBeUndefined();
  });

  it('compares names case-insensitively and returns nothing for unique contacts', () => {
    const unique = detectDuplicates(
      [mkDraft('Unique Person', ['unique@x.com'], ['2348077777777'])],
      existing,
    );
    expect(unique).toEqual([]);

    const nameCase = detectDuplicates(
      [mkDraft('EMEKA  Nwos', ['other@x.com'], ['2348055555555'])],
      existing,
    );
    expect(nameCase).toEqual([
      { draftIndex: 0, existingId: 'c2', existingIndex: 1, matchOn: 'name' },
    ]);
  });
});

// ─── Export round trips ──────────────────────────────────────────────────────

describe('export round trips', () => {
  const drafts: ContactDraft[] = [
    {
      sourceRow: 1,
      fullName: 'Adaeze Obi',
      firstName: 'Adaeze',
      lastName: 'Obi',
      organization: 'Sample Estates & Lettings',
      title: 'Tenant',
      emails: ['adaeze@example.com', 'adaeze2@example.com'],
      phones: [
        { original: '+234 801 234 5678', normalized: '2348012345678' },
        { original: '0802 345 6789', normalized: '2348023456789' },
      ],
      address: '12 Marina Street, Lagos Island',
      note: 'Prefers WhatsApp',
      url: 'https://example.com/adaeze',
      issues: [],
    },
    {
      sourceRow: 2,
      fullName: 'Tunde Bakare',
      emails: ['tunde@example.com'],
      phones: [{ original: '08031234567', normalized: '2348031234567' }],
      issues: [],
    },
  ];

  it('draftsToCsv → parseCsvContacts → mapRowsToDrafts preserves names, emails and phones', () => {
    const csv = draftsToCsv(drafts);
    expect(csv.split('\r\n')[0]).toBe(CONTACTS_CSV_TEMPLATE.split('\r\n')[0]);
    const reparsed = parseCsvContacts(csv);
    expect(reparsed.issues).toEqual([]);
    const { drafts: redrafts, issues } = mapRowsToDrafts(reparsed.rows);
    expect(issues).toEqual([]);
    expect(redrafts.map((d) => d.fullName)).toEqual(['Adaeze Obi', 'Tunde Bakare']);
    expect(redrafts[0].emails).toEqual(['adaeze@example.com', 'adaeze2@example.com']);
    expect(redrafts[0].phones.map((p) => p.original)).toEqual([
      '+234 801 234 5678',
      '0802 345 6789',
    ]);
    expect(redrafts[0].phones.map((p) => p.normalized)).toEqual([
      '2348012345678',
      '2348023456789',
    ]);
    expect(redrafts[1].phones[0].normalized).toBe('2348031234567');
  });

  it('draftsToVCard emits BEGIN/END per draft and re-parses losslessly', () => {
    const vcf = draftsToVCard(drafts);
    expect((vcf.match(/BEGIN:VCARD/g) ?? []).length).toBe(drafts.length);
    expect((vcf.match(/END:VCARD/g) ?? []).length).toBe(drafts.length);
    const { drafts: redrafts, issues } = parseVCardContacts(vcf);
    expect(issues).toEqual([]);
    expect(redrafts).toHaveLength(drafts.length);
    expect(redrafts[0].fullName).toBe('Adaeze Obi');
    expect(redrafts[0].firstName).toBe('Adaeze');
    expect(redrafts[0].lastName).toBe('Obi');
    expect(redrafts[0].phones.map((p) => p.normalized)).toEqual([
      '2348012345678',
      '2348023456789',
    ]);
    expect(redrafts[0].emails).toEqual(['adaeze@example.com', 'adaeze2@example.com']);
    expect(redrafts[0].organization).toBe('Sample Estates & Lettings');
    expect(redrafts[0].address).toBe('12 Marina Street, Lagos Island');
    expect(redrafts[0].note).toBe('Prefers WhatsApp');
    expect(redrafts[0].url).toBe('https://example.com/adaeze');
    expect(redrafts[1].fullName).toBe('Tunde Bakare');
    expect(redrafts[1].phones[0].normalized).toBe('2348031234567');
  });
});

// ─── Sample template ─────────────────────────────────────────────────────────

describe('CONTACTS_CSV_TEMPLATE', () => {
  it('parses clean through parseCsvContacts + mapRowsToDrafts with zero issues', () => {
    const parsed = parseCsvContacts(CONTACTS_CSV_TEMPLATE);
    expect(parsed.issues).toEqual([]);
    expect(parsed.headers).toEqual([
      'Full Name',
      'First Name',
      'Last Name',
      'Organization',
      'Title',
      'Email',
      'Email 2',
      'Phone',
      'Phone 2',
      'Address',
      'Note',
      'URL',
    ]);
    const { drafts, issues } = mapRowsToDrafts(parsed.rows);
    expect(issues).toEqual([]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].fullName).toBe('Adaeze Obi');
    expect(drafts[0].emails).toEqual(['adaeze@example.com']);
    expect(drafts[0].phones).toEqual([
      { original: '+234 801 234 5678', normalized: '2348012345678' },
    ]);
    expect(drafts[0].issues).toEqual([]);
  });
});

// ─── Import report ───────────────────────────────────────────────────────────

describe('buildImportReport', () => {
  it('renders the summary line with counts', () => {
    expect(buildImportReport(10, 1, 1, 0, [])).toBe(
      'Imported 12 contacts (10 created, 1 updated, 1 skipped, 0 failed)',
    );
  });

  it('appends bulleted issues on separate lines', () => {
    const report = buildImportReport(1, 0, 0, 1, ['Row 2: Invalid email: nope']);
    expect(report).toContain('Imported 2 contacts (1 created, 0 updated, 0 skipped, 1 failed)');
    expect(report).toContain('• Row 2: Invalid email: nope');
    expect(report.split('\n').length).toBeGreaterThan(1);
  });
});
