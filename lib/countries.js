// Share-ownership tests by country, checked on 30 December 2026. Shares only: every law here also has other tests,
// such as votes or the power to appoint directors. `counting` says how sure we are about the counting method.
export const RULE = { PROPORTIONAL: 0, INDIA: 1, MAJORITY: 2 };
export const COUNTRIES = {
  VN: { name: 'Vietnam', limitBps: 2500, inclusive: true, rule: RULE.PROPORTIONAL, stated: false, law: 'Decree 168/2025, Article 17', url: 'https://english.luatvietnam.vn/decree-no-168-2025-nd-cp-dated-june-30-2025-of-the-government-on-enterprise-registration-404361-doc1.html' },
  IN: { name: 'India', limitBps: 1000, inclusive: true, rule: RULE.INDIA, stated: true, law: 'Significant Beneficial Owners Rules 2018, rule 2(1)(h)', url: 'https://indiankanoon.org/doc/4777795/' },
  NG: { name: 'Nigeria', limitBps: 500, inclusive: true, rule: RULE.PROPORTIONAL, stated: false, law: 'Companies and Allied Matters Act 2020, sections 119 and 868', url: 'https://bor.cac.gov.ng/' },
  BR: { name: 'Brazil', limitBps: 2500, inclusive: false, rule: RULE.PROPORTIONAL, stated: false, law: 'IN RFB 2.119/2022, Article 53', url: 'https://www.legisweb.com.br/legislacao/?id=439318' },
  GB: { name: 'United Kingdom', limitBps: 2500, inclusive: false, rule: RULE.MAJORITY, stated: true, law: 'Companies Act 2006, Schedule 1A', url: 'https://legislation.gov.uk/ukpga/2006/46/schedule/1A/part/3/2024-01-04' },
  US: { name: 'United States', limitBps: 2500, inclusive: true, rule: RULE.PROPORTIONAL, stated: false, law: "FinCEN's customer due diligence rule", url: 'https://docsapi.co/resources/blogs/beneficial-ownership-verification' },
};
export const COUNTING = [
  'Percentages are multiplied along each chain, then added.',
  'More than half of a company counts as everything it holds. People with direct shares only are not reported.',
  'More than half of a company counts as everything it holds. Direct shares count too.',
];
