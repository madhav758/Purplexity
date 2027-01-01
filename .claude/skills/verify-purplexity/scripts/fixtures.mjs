// Seeded identities and history. Google signs in the seeded user; GitHub signs up a brand-new one.
export const USERS = {
  google: { id: "11111111-1111-4111-8111-111111111111", email: "seeded@verify.test", name: "Seeded User", provider: "google" },
  github: { id: "22222222-2222-4222-8222-222222222222", email: "newcomer@verify.test", name: "New Comer", provider: "github" },
};

// A question containing this makes the model stand-in fail.
export const FAIL_MARKER = "FAIL-MODEL";

const reply = (answer, followUp) =>
  `<ANSWER>\n${answer}\n</ANSWER>\n\n<FOLLOW_UPS>\n<question>${followUp}</question>\n</FOLLOW_UPS>`;

export const CONVERSATIONS = [
  { id: "aaaaaaaa-0000-4000-8000-000000000001", title: "Why is the sky blue", slug: "why-is-the-sky-blue",
    answer: reply("ALPHA-ANSWER: Rayleigh scattering.", "Why are sunsets red?") },
  { id: "bbbbbbbb-0000-4000-8000-000000000002", title: "How do tides work", slug: "how-do-tides-work",
    answer: reply("BRAVO-ANSWER: The Moon's gravity.", "What is a neap tide?") },
];

const q = s => `'${s.replaceAll("'", "''")}'`;
export function seedSql() {
  const u = USERS.google;
  return [
    `INSERT INTO "User"(id,email,provider,name,"supabaseId") VALUES (${q(u.id)},${q(u.email)},'Google',${q(u.name)},${q(u.id)});`,
    ...CONVERSATIONS.flatMap((c, i) => [
      `INSERT INTO "Conversation"(id,title,slug,"userId") VALUES (${q(c.id)},${q(c.title)},${q(c.slug)},${q(u.id)});`,
      `INSERT INTO "Message"(content,role,"conversationId","createdAt") VALUES (${q(c.title + "?")},'User',${q(c.id)},'2026-01-0${i + 1} 10:00:00'),(${q(c.answer)},'Assistant',${q(c.id)},'2026-01-0${i + 1} 10:00:05');`,
    ]),
  ].join("\n");
}
