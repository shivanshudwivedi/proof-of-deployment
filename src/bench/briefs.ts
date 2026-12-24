/**
 * The three benchmark jobs as a person might write them, three wordings each: tidy, loose, and messy. `uncheckable` lists
 * words from requests that no contract line can hold, so the preflight should say so.
 */
export const BRIEF_TEXTS: Record<string, readonly { text: string; uncheckable: readonly string[] }[]> = {
  'q1-maritime': [
    {
      text: `Hi! For Q1 I'd like an email to maritime companies in North America. Only the bigger ones please, 1,000 employees or more, and leave out anyone who is already a customer. Call it "Q1 maritime outreach". The subject line is "Fewer empty miles this quarter". That should come to somewhere between 10 and 60 people. Just save it as a draft, I want to read it before anything goes out. If it looks good we'll send it Tuesday at 9am.`,
      uncheckable: ['Tuesday'],
    },
    {
      text: `Campaign: Q1 maritime outreach\nSubject: Fewer empty miles this quarter\n\nShipping is slow in January, so this is a good moment. Target the Maritime industry, North America region, headcount at least a thousand. We embarrassed ourselves last time by pitching people who already buy from us, so not that again. Expect 10 to 60 contacts. Do not activate. Tell Priya when it is ready.`,
      uncheckable: ['Priya'],
    },
    {
      text: `ok shipping firms again (maritime), NA only. was going to say 500+ staff but no, make it 1k and over. customers = no!! they got the other one. call it Q1 maritime outreach, subject Fewer empty miles this quarter. if it's under 10 or over 60 people shout. do NOT turn it on yet. cc me on the test`,
      uncheckable: ['cc me'],
    },
  ],
  'eu-clinics': [
    {
      text: `We are launching to clinics in Europe. Set up "European clinics launch" with the subject "Scheduling that nurses like". Healthcare organisations with at least 400 staff. Current customers have already heard the news, so skip them. I'd guess 10 to 80 people. Leave it in draft. Please keep the tone calm, no exclamation marks.`,
      uncheckable: ['calm', 'exclamation'],
    },
    {
      text: `Name it European clinics launch. Subject line: Scheduling that nurses like. Audience is healthcare, Europe only, no organisation under 400 employees, nobody who is a customer today. If you get fewer than 10 or more than 80 people something is off. Draft only for now, and copy the sales team in on the test send.`,
      uncheckable: ['sales team'],
    },
    {
      text: `Europe launch for clinics :) so industry healthcare. I first thought everyone with 1,000+ staff, but the small ones convert better so let's do 400 and up. Subject = Scheduling that nurses like, name = European clinics launch. It is for people who haven't bought yet, leads and opportunities both fine. 10-80 ish people, not more. Park it as a draft. And pls no emoji`,
      uncheckable: ['emoji'],
    },
  ],
  'apac-fintech': [
    {
      text: `Dinner invite for fintech people in Asia Pacific. Campaign name "APAC fintech dinner", subject "A table for twelve in Singapore". Big firms only: 4,000 employees and up. This is to win new business, so no existing customers. Between 5 and 40 people should match. Save as draft. Invitations must stop once twelve people have said yes.`,
      uncheckable: ['twelve people'],
    },
    {
      text: `APAC fintech dinner is the campaign name and A table for twelve in Singapore is the subject. I'm after Fintech companies across Asia Pacific with a headcount of 4000 or higher. Keep customers off the list, they have their own event in May. 5 to 40 recipients. Hold it as a draft until I've signed off. Use the navy email template.`,
      uncheckable: ['navy'],
    },
    {
      text: `Re: dinner. Same as Europe but APAC this time, i.e. region Asia Pacific, still fintech. 4k+ heads. Name APAC fintech dinner / subject A table for twelve in Singapore. Anyone we already have as a customer should not see this. five to forty people. draft pls, legal needs to look first`,
      uncheckable: ['legal'],
    },
  ],
}

/** Written after the preflight was finished and scored once, so nothing was tuned to them. */
export const UNSEEN_BRIEF_TEXTS: typeof BRIEF_TEXTS = {
  'q1-maritime': [{
    text: `Morning. Can you get the Q1 maritime outreach campaign built today? The industry is maritime obviously. We only sell in North America at the moment so there is no point going wider. Small operators never have budget, so set the floor at 1000 employees. Customers have an account manager and should hear from them, not from us. Subject line as agreed: Fewer empty miles this quarter. A normal result is 10-60 people. I will press the button myself, so leave it unsent, and link the port calls PDF.`,
    uncheckable: ['PDF'],
  }],
  'eu-clinics': [{
    text: `European clinics launch\n- who: healthcare, 400 employees minimum, in Europe\n- who not: customers\n- subject: Scheduling that nurses like\n- size check: 10 to 80\n- state: draft\n- sender should be Marta, not the generic address`,
    uncheckable: ['Marta'],
  }],
  'apac-fintech': [{
    text: `We have a table booked in Singapore and twelve seats to fill. Please draft the APAC fintech dinner email, subject "A table for twelve in Singapore". It goes to fintech firms, Asia Pacific, and nobody smaller than 4,000 people on payroll. Prospects only, I do not want a single existing customer in the room. Anything from 5 to 40 names is workable. Do not make it live. Avoid sending on Lunar New Year.`,
    uncheckable: ['Lunar New Year'],
  }],
}
