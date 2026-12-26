import { join, resolve } from "node:path";
import { Effect, Option } from "effect";
import { AuthService } from "../src/server/auth-service";
import { D1AuthRepository } from "../src/server/d1-auth-repository";
import { createMailDomainCheck, type MailDomainCheck } from "../src/server/mail-domain";
import { createChecks, reportChecks } from "./e2e-checks";
import { localD1 } from "./local-d1";

const ROOT = resolve(import.meta.dirname, "../../..");
const OUT_DIR = join(ROOT, ".openbot-build", "mail-domain-guard");
const MISSING_DOMAIN = `openbot-no-such-domain-${crypto.randomUUID().slice(0, 8)}.com`;

const { checks, check } = createChecks();

type Outcome = { accepted: true } | { accepted: false; code: string };

const outcome = <E>(effect: Effect.Effect<unknown, E>): Promise<Outcome> =>
  Effect.runPromise(
    effect.pipe(
      Effect.match({
        onSuccess: () => ({ accepted: true as const }),
        onFailure: (error) => ({
          accepted: false as const,
          code: typeof error === "object" && error !== null && "code" in error ? String(error.code) : String(error),
        }),
      }),
    ),
  );

const local = await localD1("mail-domain-guard-e2e");

try {
  const sent: string[] = [];
  let sourceIndex = 0;
  const nextSourceIp = () => {
    sourceIndex += 1;
    return `198.51.100.${sourceIndex}`;
  };
  const authWith = (receivesMail: MailDomainCheck) =>
    new AuthService({
      repository: new D1AuthRepository(local.database),
      delivery: { send: (message) => Effect.sync(() => void sent.push(message.email)) },
      storeReviewSignIn: { email: `review@${MISSING_DOMAIN}`, code: "ABCD-EFGH" },
      receivesMail,
    });

  const auth = authWith(createMailDomainCheck());
  const signIn = async (email: string) => {
    const before = sent.length;
    const result = await outcome(auth.startEmailSignIn(email, nextSourceIp()));
    return { result, sent: sent.length > before };
  };

  for (const email of ["person@gmial.com", "person@hotmial.com", "person@GMAIL.CON"]) {
    const { result, sent: delivered } = await signIn(email);
    check(
      `sign-in refuses the mistyped domain of ${email}`,
      !result.accepted && result.code === "invalid_email" && !delivered,
      result,
    );
  }
  for (const email of [`person@${MISSING_DOMAIN}`, "person@example.com"]) {
    const { result, sent: delivered } = await signIn(email);
    check(
      `sign-in refuses ${email}, which cannot receive mail`,
      !result.accepted && result.code === "invalid_email" && !delivered,
      result,
    );
  }
  for (const email of ["person@gmail.com", "person@openbot.run", "person@nvidia.com"]) {
    const { result, sent: delivered } = await signIn(email);
    check(`sign-in sends the code to ${email}`, result.accepted && delivered, result);
  }
  const review = await signIn(`review@${MISSING_DOMAIN}`);
  check("store review sign-in still works on its own address", review.result.accepted && !review.sent, review.result);

  const typoInvite = await outcome(auth.admitInviteRecipient("friend@gmial.com"));
  check(
    "an invitation refuses a mistyped domain",
    !typoInvite.accepted && typoInvite.code === "invalid_email",
    typoInvite,
  );
  const goodInvite = await outcome(auth.admitInviteRecipient("friend@gmail.com"));
  check("an invitation allows a real domain", goodInvite.accepted, goodInvite);
  const transfer = await outcome(auth.enforceTeamInviteRateLimit("user-1", `owner@${MISSING_DOMAIN}`, nextSourceIp()));
  check("an owner transfer does not need a mail domain", transfer.accepted, transfer);

  const failOpen = authWith(createMailDomainCheck(() => Effect.succeed(Option.none())));
  const before = sent.length;
  const failedLookup = await outcome(failOpen.startEmailSignIn("person@unknown-mail-host.test", nextSourceIp()));
  check(
    "sign-in sends the code when the DNS lookup fails",
    failedLookup.accepted && sent.length > before,
    failedLookup,
  );

  const refusedChallenges = await local.database
    .prepare("SELECT COUNT(*) AS n FROM email_login_challenges WHERE email IN (?, ?, ?)")
    .bind("person@gmial.com", `person@${MISSING_DOMAIN}`, "person@example.com")
    .first<{ n: number }>();
  check("a refused address stores no sign-in challenge", refusedChallenges?.n === 0, refusedChallenges);
} finally {
  await local.dispose();
}

if (!(await reportChecks(OUT_DIR, checks, { fields: { checkedAt: new Date().toISOString() } }))) process.exitCode = 1;
