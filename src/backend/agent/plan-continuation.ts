import {
  CONVERSATION_PLAN_ITEM_TYPE,
  type ConversationMessage,
  type ConversationPlan,
  type ConversationPlanStep,
  isPlanStoppedNotice,
} from "@openbot/contracts/ipc";
import {
  type AcknowledgedRequest,
  acknowledgedRequestContinuationPrompt,
  compactionContinuationPrompt,
  finishCheckContinuationPrompt,
  nextStepContinuationPrompt,
  planContinuationPrompt,
  providerExitContinuationPrompt,
  routineRunContinuationPrompt,
} from "./delivery-content";
import { describesPromisedWork, promisesOnlyWork } from "./work-promise";

const CONTINUATION_LIMIT = 30;

type ContinuationKind = "plan" | "nextStep" | "finishCheck" | "compaction" | "providerExit" | "acknowledged";

export type FinishCheckMode = "no" | "allowed" | "only";

type StepContinuationKind = Extract<ContinuationKind, "plan" | "nextStep">;

export interface FinishCheckPending {
  kind: "check";
  continuations: number;
  earlierGaps: readonly string[];
  replaces?: StepContinuationKind;
  openSteps?: readonly string[];
  elseStops?: true;
}

const STOPPED = { kind: "stopped" } as const;

const LIMIT_REACHED = { kind: "limitReached" } as const;

const IDLE_TURN_LIMIT = 2;
const ROUTINE_RUN_LIMIT = 3;

const ORIGIN_COUNTS_KEPT = 200;
const NEXT_STEP_ANSWER_MAX = 400;
const CONTINUE_VERB = "(?:continue|keep going|go on|carry on|move on)";
const WORK_PARTS =
  "(?:steps|work|items|parts|ones|tasks|files|tests|changes|fixes|edits|checks|pages|sections|list|plan)";
const REST_OF_WORK = String.raw`(?:\s+(?:with|to|on)\s+(?:the\s+)?(?:next(?:\s+(?:steps?|ones?|parts?|phases?|items?))?|rest(?:\s+of\s+(?:it|them|the\s+${WORK_PARTS}))?|remaining(?:\s+${WORK_PARTS})?|steps?\s+\d+))?`;
const ASKS_TO_CONTINUE = new RegExp(
  String.raw`^(?:[^?？]*[.!]\s+)?(?:(?:(?:shall|should|can|may)\s+i|(?:do\s+you\s+)?want\s+me\s+to|would\s+you\s+like\s+me\s+to|ok(?:ay)?\s+(?:if\s+i|to))\s+)?${CONTINUE_VERB}${REST_OF_WORK}\s*\?+$`,
  "i",
);
const CODE = /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$|`[^`\n]+`/gmu;
const ENDS_QUESTION = /[?？](?=[!！"'”’»)\]）」』]*(?:\s|$|\P{ASCII}|[:：]\s*$))/gu;
const YES_OR_NO =
  "(?:yes|yep|no|nope|sim|não|sí|oui|non|ja|nein|nee|tak|nie|да|нет|はい|いいえ|是的?|不是|没有|네|아니요)";
const ANSWERS_YES_OR_NO = new RegExp(
  String.raw`^[^\p{L}]*${YES_OR_NO}(?:\s+[-–—]\s|\s*(?:[–—.,:;!。、，：；！]|$))(?!\s*${YES_OR_NO}(?:\s+or\s|\s*(?:[.,:;!?)、。，：；！？）]|$)))`,
  "iu",
);
const SENTENCE_CHAR = String.raw`(?:[^.!?\n]|\.(?=\S))`;
const NOT_WAITING = String.raw`(?!${SENTENCE_CHAR}*\b(?:(?:if|when|once|after|unless|until|as\s+soon\s+as)\s+(?:you|your)|get\s+back|once\s+approved|(?:your|the\s+user['’]s)\s+(?:approval|confirmation|permission)|later|tomorrow|next\s+(?:week|month|time)|back\s+in)\b)`;
const NAMES_NEXT_STEP = new RegExp(
  String.raw`(?:\blet me now\b|\bnow let me\b|\bi['’]ll now\b|\bi will now\b|\bnow i(?:['’]ll| will)\b|\bnext,?\s+i(?:['’]ll| will)\b)(?!\s+(?:wait|hold|pause|stop)\b)${NOT_WAITING}[^.!?\n]{0,100}[.:…]?\s*$`,
  "i",
);

const WORK_VERB = String.raw`(?:run|re-?run|check|test|fix|update|edit|write|create|add|build|install|open|read|look|search|inspect|review|verify|start|try|apply|implement|rename|move|refactor|debug|finish|continue|configure|set\s+up|generate|download|compile|patch|query|consult(?!\s+with\b)|fetch|retrieve|pull|call(?!\s+back\b|\s+(?:it|this|that)\s+(?!now\b)[a-z]))`;
const WORK_GERUND = String.raw`(?:(?:re-?)?running(?!\s+(?:late|low|out|behind|into)\b)|checking(?!\s+with\b)|testing|fixing|updating|editing|writing(?!\s+to\b)|creating|adding|building|installing|opening|reading|looking\s+(?:at|into|up|through|for(?!\s+your\b))|searching|inspecting|reviewing|verifying|trying(?!\s+(?:my|our)\b)|applying|implementing|refactoring|debugging|configuring|generating|downloading|compiling|patching|querying|consulting(?!\s+with\b)|fetching|retrieving|pulling)`;
const SENTENCE_START = String.raw`(?:^|[.!:…–—]\s+|\s-\s+|\n\s*)`;
const ANNOUNCES_WORK = new RegExp(
  String.raw`${SENTENCE_START}(?:(?:ok(?:ay)?|now|next|first|then|so)[,:]?\s+)*(?:let\s+me|i['’]ll|i\s+will|i['’]m\s+going\s+to|i\s+am\s+going\s+to)\s+(?:(?:now|first|next|then|also|quickly)\s+)?${WORK_VERB}\b(?!\s+you\b)${NOT_WAITING}${SENTENCE_CHAR}{0,120}[.:…]?\s*$`,
  "i",
);
const ACTION_GERUND = String.raw`(?:${WORK_GERUND}|calling(?!\s+(?:it|this|that)\s+(?!now\b)[a-z])|asking(?!\s+(?:you|your)\b)|retrying|starting(?!\s+to\b)|saving)`;
const ACTION_OBJECT =
  "(?:it|them|that|this|those|these|the|a|an|for|to|up|out|in|on|into|over|back|all|each|every|my|our)";
const RUNS_AS_STATE = String.raw`running\s+(?:as|on|in|under)\b`;
const STATES_WORK = new RegExp(
  String.raw`${SENTENCE_START}(?:(?:ok(?:ay)?|now|so)[,:]?\s+)*(?:(?:i['’]m|i\s+am)\s+(?:now\s+)?(?!${RUNS_AS_STATE})${WORK_GERUND}\b(?!\s+you\b)${NOT_WAITING}${SENTENCE_CHAR}{0,120}[.:…]?|${ACTION_GERUND}\b${NOT_WAITING}${SENTENCE_CHAR}{0,120}(?:…|\.{3}))\s*$`,
  "i",
);
const STATE_WORD =
  "(?:works?|worked|pass(?:es|ed)?|fails?|failed|is|are|was|were|be|been|succeed(?:s|ed)?|runs?|ran|loads?|loaded|shows?|showed|looks?|looked|returns?|returned|takes?|took|keeps?|kept|crash(?:es|ed)?|fix(?:es|ed)|solve[sd]?|resolve[sd]?|help(?:s|ed)|makes?|made|breaks?|broke|needs?|needed|gets?|got|causes?|caused|lets|allows?|allowed|stops?|stopped|gave|threw|hit|printed|produced|came|went|said|told|seems?|feels?|stays?|does|did|has|have|had|can|could|will|would|should|no|not|never|(?:does|did|is|are|was|were|can|won|has|have)n['’]t)";
const ACTION_WORD = String.raw`\s+(?!${STATE_WORD}(?![\w'’]))(?![^\s!?,;]*[^\s.!?,;s]s\s+(?!now\b)[^\s.!?,;])(?:[^\s.!?,;]|\.(?=\S))+`;
const DOES_WORK_NOW = new RegExp(
  String.raw`${SENTENCE_START}(?:(?:ok(?:ay)?|now|so)[,:]?\s+)*(?:(?!running\s+(?:on|in)\b)${ACTION_GERUND}\s+(?:now|${ACTION_OBJECT}\b${NOT_WAITING}(?:${ACTION_WORD}){0,6}\s+now)|(?:retrying|starting|restarting|trying\s+again)\s+(?:with|by)\b${NOT_WAITING}(?:${ACTION_WORD}){1,3})[\s.!…]*$`,
  "i",
);

const PT_WORK_VERBS = [
  "ver",
  "olhar",
  "dar uma olhada",
  "rodar",
  "executar",
  "verificar",
  "checar",
  "conferir",
  "testar",
  "corrigir",
  "consertar",
  "atualizar",
  "editar",
  "escrever",
  "criar",
  "adicionar",
  "compilar",
  "instalar",
  "abrir",
  "ler",
  "procurar",
  "buscar",
  "pesquisar",
  "inspecionar",
  "revisar",
  "analisar",
  "investigar",
  "consultar",
  "acessar",
  "baixar",
  "carregar",
  "listar",
  "obter",
  "puxar",
  "aplicar",
  "implementar",
  "renomear",
  "mover",
  "refatorar",
  "depurar",
  "validar",
  "tentar",
  "iniciar",
  "começar",
  "continuar",
  "terminar",
  "finalizar",
  "configurar",
  "gerar",
];
const ptPattern = (verbs: readonly string[]) =>
  `(?:${verbs.map((verb) => verb.replaceAll(" ", "\\s+")).join("|")})(?!\\p{L})`;
const PT_WORK_VERB = ptPattern(PT_WORK_VERBS);
const PT_WORK_GERUND = ptPattern(
  PT_WORK_VERBS.filter((verb) => verb !== "ver").map((verb) => verb.replace(/r(?=\s|$)/, "ndo")),
);
const PT_NOT_WAITING = String.raw`(?!${SENTENCE_CHAR}*(?:\b(?:se|quando|assim\s+que|depois\s+que|logo\s+que|caso)\s+(?:você|voce|vc|o\s+senhor|a\s+senhora)|\b(?:se|caso|quando)\s+(?:quiser|queira|preferir|prefira|desejar|deseje|puder|possa|achar|ache|precisar|precise)(?!\p{L})|\b(?:sua|tua)\s+(?:aprovação|aprovacao|confirmação|confirmacao|autorização|autorizacao|permissão|permissao|resposta)|\bmais\s+tarde|\bem\s+breve|\bdaqui\s+a\s+pouco|\bdepois(?=\s*[.!…]*\s*$)|\bamanh|\bpróxima\s+(?:semana|vez)|\bdepois\s+(?:te|lhe)\s+(?:aviso|falo)|\b(?:te|lhe)\s+(?:retorno|dou\s+(?:um\s+)?retorno)|\b(?:retorno|volto)\s+(?:em|mais|depois)))`;
const PT_RUNS_AS_STATE = String.raw`(?:rodando|executando)\s+(?:como|n[oa]s?|em|num|numa|sob)(?!\p{L})`;
const PT_ANNOUNCES_WORK = new RegExp(
  String.raw`${SENTENCE_START}(?:(?:ok(?:ay)?|certo|beleza|agora|então|primeiro|em\s+seguida)[,:]?\s+)*(?:(?:(?:eu\s+)?(?:vou|irei)\s+(?:agora\s+|já\s+|primeiro\s+)?|deix[ae](?:-me|\s+eu)\s+)${PT_WORK_VERB}${PT_NOT_WAITING}${SENTENCE_CHAR}{0,120}[.:…]?|(?:eu\s+)?(?:estou|tô)\s+(?:agora\s+)?(?!${PT_RUNS_AS_STATE})${PT_WORK_GERUND}${PT_NOT_WAITING}${SENTENCE_CHAR}{0,120}[.:…]?|${PT_WORK_GERUND}${PT_NOT_WAITING}${SENTENCE_CHAR}{0,120}(?:…|\.{3}))\s*$`,
  "iu",
);

const NOTHING_FROM_USER =
  /(?:(?<=[.!…])\s+|\s*\n\s*)(?:nothing\s+(?:else\s+)?(?:(?:needed|required)\s+)?(?:from\s+you|for\s+you\s+to\s+do)|no\s+action\s+(?:needed|required)\s+from\s+you|(?:de\s+(?:você|voce|vc)|da\s+sua\s+parte)[,:]?\s+nada|nada\s+(?:de\s+(?:você|voce|vc)|da\s+sua\s+parte|para\s+(?:você|voce|vc)\s+fazer)|(?:você|voce|vc)\s+não\s+precisa\s+fazer\s+nada)[.!]?\s*$/iu;

const WAITS_FOR_USER =
  /\b(?:i['\u2019]ll|i will|i['\u2019]m going to|let me)\s+(?:now\s+)?(?:wait|hold|pause|stop)\b|\bwaiting\s+(?:for|on)\s+(?:you|your)\b/i;

function lastLine(answer: string | undefined): string {
  return (answer?.trimEnd().split("\n").at(-1) ?? "").replace(/[*_`>#]/g, "").trim();
}

function asksToContinue(answer: string | undefined): boolean {
  return ASKS_TO_CONTINUE.test(lastLine(answer));
}

export function waitsForUser(answer: string | undefined): boolean {
  const line = lastLine(answer);
  return (/[?？]/.test(line) && !ASKS_TO_CONTINUE.test(line)) || WAITS_FOR_USER.test(line);
}

const FUTURE_CHECK_IN =
  /\b(?:i['’]ll|i will)\s+check (?:in|back)(?: with you)? (?=before\b|after\b|later\b|tomorrow\b|tonight\b|closer to\b|at \d|in \d)/gi;

function nextStepTiming(answer: string | undefined): "now" | "unclear" | null {
  if (asksToContinue(answer)) return "now";
  const text = answer?.trim() ?? "";
  if (text.length === 0 || text.length > NEXT_STEP_ANSWER_MAX) return null;
  const immediate = text.replace(FUTURE_CHECK_IN, "");
  if (NAMES_NEXT_STEP.test(immediate.slice(-160))) return "now";
  const plain = immediate
    .replace(/[*_`>#]/g, "")
    .trimEnd()
    .replace(NOTHING_FROM_USER, "");
  const announcement = ANNOUNCES_WORK.exec(plain) ?? PT_ANNOUNCES_WORK.exec(plain);
  if (announcement) {
    const action = announcement[0].replace(
      /\b(?:from\s+now\s+on|a\s+partir\s+de\s+agora|de\s+agora\s+em\s+diante)\b/gi,
      "",
    );
    const futureAfterResult =
      (announcement.index > 0 || action !== announcement[0]) &&
      /\b(?:i(?:['’]ll|\s+will)|vou|irei)\b/i.test(action) &&
      !/\b(?:now|agora|já)(?!\p{L})/iu.test(action);
    return futureAfterResult ? "unclear" : "now";
  }
  return STATES_WORK.test(plain) || DOES_WORK_NOW.test(plain) ? "now" : null;
}

const STARTS_WITH_ANNOUNCEMENT = new RegExp(
  String.raw`^(?:(?:ok(?:ay)?|now|next|first|then|so|and|agora|então|primeiro|em\s+seguida)[,:]?\s+)*(?:let\s+me|i['’]ll|i\s+will|i['’]m|i\s+am|(?:eu\s+)?(?:vou|irei|estou|tô)|deix[ae](?:-me|\s+eu)|${WORK_GERUND}|${PT_WORK_GERUND})(?!\p{L})`,
  "iu",
);
const RESTATES_REQUEST =
  /^(?:(?:so|ok(?:ay)?|now)[,:]?\s+)*(?:the\s+user|[oa]\s+usuári[oa])\s+(?:(?:now|also|just|only|agora|também|só)\s+)?(?:says?|said|asks?|asked|wants?|wanted|would\s+like|requests?|requested|diz|disse|pede|pediu|quer|queria)(?!\p{L})/iu;
const QUOTED_REQUEST = /(\s(?:says?|said|asks?|asked|diz|disse|pede|pediu))[,:]?\s*["“][^"“”\n]*["”]/giu;
const ACKNOWLEDGES =
  /^(?:ok(?:ay)?|sure|got it|great|good|alright|perfect|understood|now|next|first|then|so|certo|beleza|entendi|agora|então|primeiro)$/iu;
const CLAUSE_BREAK = /[,:;()–—]|\s-\s|\s(?:but|because|since|although|however|while|mas|porque|pois|embora)\s/iu;
const SECOND_FACT = new RegExp(
  String.raw`\s(?:and|or|which|who|that|e|ou|que)\s|(?<![\p{L}'’])(?:${STATE_WORD}|é|são|está|estão|foi|foram|tem|têm)(?![\p{L}'’])`,
  "iu",
);
const JOINED_FACT = new RegExp(
  String.raw`\s(?:and|e)\s.*(?<![\p{L}'’])(?:${STATE_WORD}|é|são|está|estão)(?![\p{L}'’])`,
  "iu",
);

function announcesStep(clause: string): boolean {
  return STARTS_WITH_ANNOUNCEMENT.test(clause) && !JOINED_FACT.test(clause) && nextStepTiming(clause) === "now";
}

function answerClauses(answer: string): string[] {
  return answer
    .replace(QUOTED_REQUEST, "$1")
    .replace(/[*_`>#]/g, "")
    .split(/(?<=[.!?…])\s+|\n+/u)
    .flatMap((sentence) => sentence.replace(/[.!…:]+\s*$/u, "").split(CLAUSE_BREAK))
    .map((clause) => clause.trim())
    .filter((clause) => clause.length > 0);
}

const onlyRestatesRequest = (clause: string) =>
  RESTATES_REQUEST.test(clause) && !SECOND_FACT.test(clause.replace(RESTATES_REQUEST, ""));

const STEP_LEAD = String.raw`(?:(?:now|next|then|so|and|finally)\s+)?`;
const STEP_ADVERB = String.raw`(?:(?:now|just|also)\s+)?`;
const STEP_DONE = "(?:done|complete|completed|finished|closed)";
const STEP_QUALIFIERS = String.raw`(?:(?:the|my|this|that|all|every|each|of|first|last|final|remaining|open|current|\d+)\s+)*`;
const STEP_LIST = String.raw`${STEP_QUALIFIERS}(?:steps?|tasks?|items?|plan|checklist|(?:(?:step|task)\s+)?list)(?:\s+\d+)?`;
const WILL_MARK_DONE = [
  new RegExp(
    String.raw`^${STEP_LEAD}(?:let\s+me|i(?:['’]ll|\s+will|(?:['’]m|\s+am)\s+going\s+to))\s+${STEP_ADVERB}mark\s+.{1,80}?\s+(?:as\s+)?${STEP_DONE}(?:\s+now)?$`,
    "iu",
  ),
  /^(?:agora\s+)?(?:vou|deixe-me|deixa\s+eu)\s+(?:agora\s+)?marcar\s+.{1,80}?\s+como\s+(?:conclu[ií]d|feit|complet)[ao]s?$/iu,
];
const markedDone = (marked: string) =>
  new RegExp(
    String.raw`^${STEP_LEAD}(?:i(?:['’]ve|\s+have)?\s+${STEP_ADVERB}marked|(?:i(?:['’]m|\s+am)\s+)?${STEP_ADVERB}marking)\s+${marked}\s+(?:as\s+)?${STEP_DONE}(?:\s+now)?$`,
    "iu",
  );
const ptMarkedDone = (marked: string) =>
  new RegExp(
    String.raw`^(?:agora\s+)?(?:marquei|marcando)\s+${marked}\s+como\s+(?:conclu[ií]d|feit|complet)[ao]s?$`,
    "iu",
  );
const MARKED_STEP_DONE = [
  markedDone(String.raw`${STEP_QUALIFIERS}steps?(?:\s+\d+)?`),
  ptMarkedDone(String.raw`(?:(?:[ao]s?|tod[ao]s?|últim[ao]s?|primeir[ao]|\d+)\s+)*(?:etapas?|passos?)(?:\s+\d+)?`),
];
const CLOSES_STEP_LIST = new RegExp(
  String.raw`^${STEP_LEAD}(?:(?:let\s+me|i(?:['’](?:ll|ve)|\s+(?:will|have))?)\s+)?${STEP_ADVERB}(?:clos|updat|complet|finish)(?:e|ed|ing)?\s+${STEP_LIST}$`,
  "iu",
);
const STEP_LIST_IS_DONE = new RegExp(
  String.raw`^(?:${STEP_LIST}\s+(?:is|are|was|were|has\s+been|have\s+been)\s+(?:(?:now|all|already)\s+)*|(?:(?:it|that|this|everything|all)(?:['’]s|\s+is)?\s+)?(?:now\s+)?)${STEP_DONE}$`,
  "iu",
);

const CLOSING_SENTENCES = [...WILL_MARK_DONE, ...MARKED_STEP_DONE];
const STEP_LIST_SENTENCES = [
  ...WILL_MARK_DONE,
  markedDone(".{1,80}?"),
  ptMarkedDone(".{1,80}?"),
  CLOSES_STEP_LIST,
  STEP_LIST_IS_DONE,
];

export function onlyClosesSteps(text: string, onlyUpdatedStepList: boolean): boolean {
  const clauses = answerClauses(text).filter((clause) => !ACKNOWLEDGES.test(clause));
  return (
    clauses.length > 0 &&
    clauses.every(
      (clause) =>
        announcesStep(clause) ||
        (onlyUpdatedStepList ? STEP_LIST_SENTENCES : CLOSING_SENTENCES).some((pattern) => pattern.test(clause)),
    )
  );
}

export function onlyAnnouncesNextStep(answer: string): boolean {
  if (answer.trim().length > NEXT_STEP_ANSWER_MAX || asksToContinue(answer)) return false;
  const clauses = answerClauses(answer);
  return (
    clauses.some(announcesStep) &&
    clauses.every((clause) => ACKNOWLEDGES.test(clause) || onlyRestatesRequest(clause) || announcesStep(clause))
  );
}

const ACCEPTS_REQUEST =
  /^(?:understood|acknowledged|got it|on it|will do|(?:i['’]m|i am) on it|recebid[oa]|entendid[oa]|entendi|compreendid[oa]|pode deixar|(?:já\s+)?(?:estou|tô)\s+nisso)$/iu;
const WORKS_ON_REQUEST =
  /^(?:(?:i['’]m|i am)\s+(?:now\s+|already\s+)?(?:working on|starting(?: on)?)\s+(?:(?:it|this|that)(?:\s+(?:right\s+)?now)?|\S.{0,80}\s(?:right\s+)?now)|(?:já\s+)?(?:estou|tô)\s+trabalhando\s+nisso(?:\s+agora)?)$/iu;
const PROMISES_REQUEST =
  /^(?:(?:i['’]ll|i will|let me)\s+(?:now\s+)?(?:(?:do|handle|take care of|start(?: on| with)?|work on|look into|get on)\s+(?:it|this|that)|start|get (?:started|going|to work|right on it))(?:\s+(?:now|right now|right away|immediately))?|(?:eu\s+)?(?:vou|irei)\s+(?:já\s+)?(?:fazer isso|cuidar disso|tratar disso|resolver isso|trabalhar nisso|ver isso|começar)(?:\s+(?:agora(?: mesmo)?|já|imediatamente))?)$/iu;
const ASKS_FOR_WORK =
  /(?:^|[.!:\n])\s*(?:(?:hi|hello|hey|please|olá|oi|hola|por favor)[,\s]+(?:[\p{L}]+,\s*)?)?(?:(?:can|could|would|will) you|(?:você\s+)?(?:pode|poderia|consegue)|¿?\s*(?:(?:me|l[oa]s?)\s+)?(?:puedes?|pod[eé]s|podr[ií]as?))(?!\p{L})/iu;

const ACCEPTS_POLITELY =
  /^(?:yes|sure\s+thing|sounds\s+good|agreed|accepted|no\s+problem|of\s+course|certainly|absolutely|right\s+away|very\s+well|noted|request\s+received|leave\s+it\s+with\s+me|(?:roger|copy)\s+that|(?:thanks|thank\s+you)(?:\s+for\s+the\s+(?:request|details))?|(?:happy|glad)\s+to(?:\s+help)?|sim|com\s+certeza|sem\s+(?:dúvida|problemas?)|combinado|perfeito|ótimo|fechado|tranquilo|tudo\s+(?:bem|certo)|(?:está|tá)\s+(?:bem|bom)|obrigad[oa](?:\s+pelo\s+pedido)?|de\s+acordo|aceito|pedido\s+aceito|(?:pode\s+)?deixar?\s+comigo|pode\s+contar\s+comigo|(?:recebi|entendi)\s+(?:o|a|seu|sua)\s+(?:pedido|solicitação|tarefa|objetivo)|(?:recebi|entendi)\s+as\s+instruções|em\s+seguida)$/iu;

const REPORTS_BACK =
  /\s+(?:and|e)\s+(?:(?:i['’]ll|i will|will|(?:eu\s+)?vou)\s+)?(?:report back|get back to you|te aviso|te avisar|retorno|retornar)(?:\s+(?:soon|when (?:it is|it['’]s|i['’]m|i am) done|quando terminar))?$/iu;

const ES_ACKNOWLEDGES =
  /^(?:vale|dale|va|venga|sale|[oó]rale|okey|sip|guay|b[aá]rbaro|estupendo|buen[ií]simo|ch[eé]vere|conforme|c[oó]mo\s+no|de\s+una|s[ií]|(?:s[ií]\s+)?claro(?:\s+que\s+s[ií])?|bueno|bien|muy\s+bien|perfecto|genial|listo|de\s+acuerdo|con\s+(?:mucho\s+)?gusto|por\s+supuesto|sin\s+problema|me\s+parece\s+bien|(?:te|le|os|les)\s+(?:aviso|avisar[eé]|informo|informar[eé]|cuento)(?:\s+(?:pronto|luego|(?:cuando|en\s+cuanto)\s+(?:lo\s+)?(?:termine|acabe|tenga|est[eé]\s+listo)))?)$/iu;
const ES_ACCEPTS_REQUEST =
  /^(?:recibid[oa](?:\s+(?:tu|su)\s+\p{L}+)?|me\s+lo\s+apunto|comprendid[oa]|anotado|enterad[oa]|o[ií]do(?:\s+cocina)?|a\s+la\s+orden|cuent[ae]\s+conmigo|tomo\s+nota|d[eé]j[ae]melo\s+a\s+m[ií]|(?:ya\s+)?estoy\s+(?:en|con)\s+ello|(?:ahora(?:\s+mismo)?\s+)?lo\s+hago(?:\s+ahora(?:\s+mismo)?)?)$/iu;
const ES_REPORTS_BACK =
  /\s+y\s+(?:ya\s+)?(?:te|le|os|les)\s+(?:aviso|avisar[eé]|informo|informar[eé]|cuento|digo|escribo|confirmo)(?:\s+(?:pronto|luego|algo|(?:cuando|en\s+cuanto)\s+(?:lo\s+)?(?:termine|acabe|tenga|est[eé]\s+listo)))?$/iu;
const ES_FACT =
  /\d|(?<!\p{L})(?:no|nada|ning[uú]n|que|porque|pues|aunque|pero|sin|est[aá]n?|es|son|era|hay|fue|he|ha|han|fall[ao]n?|falta[n]?|tiene[n]?|\p{L}+(?:ó|aron|ieron))(?!\p{L})/iu;

export function onlyAcknowledgesRequest(answer: string): boolean {
  if (answer.trim().length > NEXT_STEP_ANSWER_MAX || /[?？]/u.test(answer)) return false;
  const clauses = answerClauses(answer.replaceAll("¡", "")).map((clause) =>
    clause.replace(REPORTS_BACK, "").replace(ES_REPORTS_BACK, ""),
  );
  const accepts = (clause: string) =>
    ACCEPTS_REQUEST.test(clause) ||
    WORKS_ON_REQUEST.test(clause) ||
    PROMISES_REQUEST.test(clause) ||
    ES_ACCEPTS_REQUEST.test(clause) ||
    promisesSpanishWork(clause) ||
    promisesOnlyWork(clause) ||
    announcesStep(clause);
  const details = new Set(
    answer.split(/(?<=[.!?…])\s+|\n+/u).flatMap((sentence) => {
      const parts = answerClauses(sentence);
      const promised = parts.findIndex(accepts);
      return promised < 0 ? [] : parts.slice(promised + 1).filter(describesPromisedWork);
    }),
  );
  return (
    clauses.some(accepts) &&
    clauses.every(
      (clause) =>
        ACKNOWLEDGES.test(clause) ||
        ES_ACKNOWLEDGES.test(clause) ||
        ACCEPTS_POLITELY.test(clause) ||
        onlyRestatesRequest(clause) ||
        accepts(clause) ||
        details.has(clause),
    )
  );
}

export function asksOnlyForAnswer(request: string): boolean {
  return /[?？]\s*$/u.test(request) && !ASKS_FOR_WORK.test(request);
}

const PORTUGUESE_WORDS = /(?<!\p{L})(?:não|vou|você|agora|isso|também)(?!\p{L})/iu;
const ES_START = String.raw`(?:^(?:y\s+)?|[,;:(–—]\s*|\s(?:y|pero|e|así\s+que)\s+)(?:(?:ok(?:ay)?|vale|dale|va|sí|claro|bueno|venga|listo|yo|primero|entonces)[,:]?\s+)*`;
const ES_NOW = String.raw`(?:ahora(?:\s+mismo)?|(?:ah)?orita(?:\s+mismo)?|en\s*seguida|ya(?:\s+mismo)?|de\s+inmediato|inmediatamente|a\s+continuaci[oó]n|en\s+este\s+momento|en\s+breve|en\s+un\s+momento)`;
const ES_PRONOUNS = String.raw`(?:(?:me|te|se|le|les|os|lo|la|los|las)\s+){0,2}`;
const ES_NOT_WORK = String.raw`(?!(?:esper|aguard|qued|estar|ser(?!\p{L}|v)|seguir\s+(?:esperando|pendiente)|par(?:ar|o)(?!\p{L})|deten|necesit|ten(?:er|go|dr)|encuentr|obteng|recib|devuelv|pued|poder|entiend|comprend|recuerd|recorda|quier|uso(?!\p{L})|cre[eo](?!\p{L})|veo(?!\p{L})|sab|record(?:ar|o)|dej(?:o|ar(?:l[oa]s?)?)(?!\p{L})|todo|solo|s[oó]lo|mismo|eso|esto|otro|nuestro|cuando|como|quedo|avis))`;
const ES_FIRST_PERSON = String.raw`(?:${ES_NOT_WORK}(?!\p{L}*(?:ad|id|ch)o(?!\p{L}))\p{L}{2,}o|voy|doy)(?!\p{L})`;
const ES_STARTS = String.raw`(?:me\s+(?:pongo|encargo|encargar[eé]|ocupo|ocupar[eé]|lanzo|meto|dispongo|dedico)|(?:empiezo|comienzo|arranco|empezar[eé]|comenzar[eé])(?!\s+cuando)|proced(?:o|er[eé])\s+(?:a|con|de)|inicio\s+(?:(?:ya|ahora)\s+)?(?:la|el|los|las)|voy\s+con\s+(?:el|la|los|las|eso|ello))(?!\p{L})`;
const ES_INFINITIVE = String.raw`\p{L}*[aeiáéí]r(?:(?:me|te|se|nos|l[oae]s?){1,2})?(?!\p{L})`;
const ES_GOING_TO = String.raw`(?:voy|vamos)\s+(?:a\s+por\s+\p{L}|a\s+${ES_NOT_WORK}${ES_INFINITIVE}|(?!esperando)\p{L}+ndo(?!\p{L}))`;
const ES_LET_ME = String.raw`(?:d[eé]j[ae]|perm[ií]t[ae]|d[eé]j[ae]n|perm[ií]t[ae]n)me\s+(?:que\s+)?${ES_NOT_WORK}(?!un\s|decir|saber)\p{L}`;
const ES_WORKING = String.raw`estoy\s+(?:ya\s+)?(?:(?!esperando|quedando)\p{L}+[aeiy]ndo|(?:por|a\s+punto\s+de)\s+\p{L}+r)(?!\p{L})`;
const ES_FUTURE = String.raw`(?:(?:me|lo|los|las)\s+${ES_NOT_WORK}\p{L}+[aei]ré(?!\p{L})|${ES_NOT_WORK}\p{L}+[aei]ré\s+(?:el|los|las|una|tu|su|tus|sus)(?!\p{L}))`;
const ES_PROMISES_WORK = [
  String.raw`(?<!(?:^|[^\p{L}])(?:no|nunca|tampoco|que|donde|si)\s+${ES_PRONOUNS})(?<!\p{L})(?:${ES_GOING_TO}|${ES_LET_ME})`,
  String.raw`${ES_START}(?:${ES_NOW}[,:]?\s+)?(?:${ES_STARTS}|${ES_WORKING}|${ES_FUTURE}|ah[ií]\s+voy(?!\p{L}))`,
  String.raw`${ES_START}${ES_NOW}[,:]?\s+(?:primero\s+)?${ES_PRONOUNS}${ES_FIRST_PERSON}`,
  String.raw`${ES_START}${ES_PRONOUNS}${ES_FIRST_PERSON}[^,;:]{0,60}\s${ES_NOW}(?=\s*(?:$|[.,;:!…]|(?:y|en|para)\s))`,
].map((pattern) => new RegExp(pattern, "iu"));
const ES_ADMITS_WORK_NOT_DONE =
  /(?<!\p{L})(?:(?:todav[ií]a|a[uú]n)\s+no\s+(?:(?:me|te|se|le|les|lo|la|los|las)\s+){0,2}(?:(?:he|hemos)(?!\p{L})|\p{L}+é(?!\p{L})|(?:est[aá]n?|qued[oó])\s+\p{L}+(?:ad|id)[oa]s?(?!\p{L}))|no\s+(?:(?:me|te|le|les|lo|la|los|las)\s+){0,2}(?:he|hemos)\s+\p{L}+[^,;:]{0,60}\s(?:todav[ií]a|a[uú]n)(?!\p{L})|(?:me\s+|a[uú]n\s+|todav[ií]a\s+)+falta(?:n)?\s+\p{L}+r(?!\p{L}))/iu;
const ES_LATER =
  /(?<!\p{L})(?:(?<!(?:para|cada|la|de|por|esta)\s+)ma[nñ]ana|(?:m[aá]s\s+tarde|(?<!(?:para|de)\s+)esta\s+(?:tarde|noche))|(?:a\s+partir\s+de|desde)\s+(?:ahora|hoy)(?!\s+mismo)|(?:ahora|hoy|aqu[ií])\s+en\s+adelante)(?!\p{L})/iu;
const ES_CONDITION =
  /(?<!\p{L})(?:si(?!\s+claro)|cuando|en\s+cuanto|una\s+vez\s+que|apenas|hasta\s+que|siempre\s+que|cada\s+vez)\s+\p{L}/iu;
const ES_WAITS_FOR_CONDITION =
  /(?<!\p{L})(?:si|cuando|en\s+cuanto|una\s+vez\s+que|apenas|hasta\s+que|solo\s+si)\s+(?:t[uú]|usted|vos|me|nos|te\s+(?:parec|veng|va)|le\s+parec|(?:lo\s+|la\s+)?(?:(?!(?:l[ae]s|(?:tod|amb|est|es|algun|vari|otr|much)as|tres)(?!\p{L}))\p{L}+(?:as|es)|autori[cz]\p{L}+|confirm\p{L}+|apruebe))(?!\p{L})/iu;
const ES_ASKS_USER =
  /(?<!\p{L})(?:(?:quedo|estoy|sigo|a)\s+(?:a\s+)?(?:la\s+espera|esperando|pendiente)|(?:espero|esperando|necesito)\s+(?:tu|su|que\s+me)|(?:tu|su)\s+(?:confirmaci|aprobaci|autorizaci)[oó]n|(?:d[ií]|dec[ií]|d[ií]ga|av[ií]sa|av[ií]se|conf[ií]rma|conf[ií]rme|p[aá]sa|env[ií]a|m[aá]nda)(?:me|nos)|(?:t[uú]|usted)\s+(?:decide|dir[aá])s?|visto\s+bueno|luz\s+verde)(?!\p{L})/iu;
const ES_TALKS_ABOUT_WORK =
  /(?<!\p{L})(?:voy\s+a|d[eé]j[ae]me|ahora)\s+(?:(?:te|le|lo)\s+)?(?:explic|resum|cont|dec|describ|aclar|mostrar|ser\s)/iu;

function leavesSpanishWorkUndone(sentence: string): boolean {
  if (ES_LATER.test(sentence) || ES_WAITS_FOR_CONDITION.test(sentence)) return false;
  if (ES_ADMITS_WORK_NOT_DONE.test(sentence)) return true;
  return ES_PROMISES_WORK.some((pattern) => {
    const promise = pattern.exec(sentence);
    return promise !== null && !ES_CONDITION.test(sentence.slice(0, promise.index));
  });
}

const ES_WORK_INFINITIVE =
  "(?:revisar|corregir|arreglar|buscar|preparar|crear|escribir|redactar|leer|mirar|ver|comprobar|verificar|probar|ejecutar|analizar|investigar|actualizar|editar|instalar|configurar|abrir|descargar|traducir|resumir|ordenar|organizar|limpiar|migrar|implementar|programar|hacer|empezar|comenzar|iniciar|consultar|recopilar|comparar|clasificar|extraer|generar|compilar|refactorizar|depurar|reproducir|completar|renombrar|rellenar|filtrar|echar)(?:l[oae]s?)?";
const ES_WORK_FIRST_PERSON =
  "(?:reviso|corrijo|arreglo|busco|preparo|escribo|redacto|leo|miro|compruebo|verifico|pruebo|ejecuto|analizo|investigo|actualizo|edito|instalo|configuro|abro|descargo|traduzco|resumo|ordeno|organizo|migro|implemento|programo|hago|consulto|comparo|clasifico|genero|compilo|depuro|reproduzco|atiendo|checo)";
const ES_PROMISES_REQUEST = [
  String.raw`^(?:yo\s+)?(?:${ES_NOW}\s+)?(?:me\s+(?:pongo|encargo|ocupo|lanzo|meto|encargar[eé]|ocupar[eé]|dispongo\s+a)|empiezo|comienzo|arranco|(?:empezar|comenzar|iniciar)[eé]|inicio\s+(?:la|el|los|las)|(?:procedo|proceder[eé]|voy)\s+a\s+${ES_WORK_INFINITIVE}|d[eé]j[ae]me\s+${ES_WORK_INFINITIVE}|${ES_WORK_INFINITIVE}é)(?!\p{L})`,
  String.raw`^(?:yo\s+)?${ES_NOW}\s+${ES_PRONOUNS}${ES_WORK_FIRST_PERSON}(?!\p{L})`,
  String.raw`^(?:yo\s+)?${ES_PRONOUNS}${ES_WORK_FIRST_PERSON}(?!\p{L}).{0,60}\s${ES_NOW}$`,
].map((pattern) => new RegExp(pattern, "iu"));

function promisesSpanishWork(clause: string): boolean {
  const request = clause.replace(/\s+que\s+(?:me|nos)\s+\p{L}+$/iu, "");
  return (
    !PORTUGUESE_WORDS.test(clause) &&
    !ES_FACT.test(request) &&
    !ES_LATER.test(request) &&
    !ES_CONDITION.test(request) &&
    ES_PROMISES_REQUEST.some((pattern) => pattern.test(request))
  );
}

const PROMISES_WORK =
  /(?:^|[^\p{L}'’])(?<!(?:^|[^\p{L}])(?:não|nao|nunca)\s+)(?:i['’]ll|i\s+will|let\s+me|i['’]m\s+going\s+to|i\s+am\s+going\s+to|(?:eu\s+)?vou|(?:eu\s+)?irei|deix[ae](?:-me|\s+eu))\s+(?!(?:not|never|know|wait|hold|pause|stop|be\s+here|aguardar|esperar|ficar\s+(?:aguardando|esperando|no\s+aguardo))(?!\p{L}))\p{L}/iu;

const REPORTS_BLOCK =
  /\b(?:i(?:['’]m| am| remain) (?:still )?(?:blocked|stuck|unable to)|i (?:hit|ran into) (?:a |an )?(?:block(?:er)?|wall|roadblock)|i (?:can(?:not|['’]t)|could(?: not|n['’]t)) (?:access|reach|open|sign in|log in|continue|proceed|complete|finish)|(?:status\s*:\s*|^)blocked|(?:please|can you|could you|you (?:need|have) to|i need you to) (?:take over|sign in|log in))\b/imu;

const UNDONE_WORK_ANSWER_MAX = 1200;
const LIST_ITEM = /^\s*(?:[-*+•]|\d+[.)])\s+/u;
const WORK_DONE_VERB =
  "(?:applied|apply|changed|change|made|make|fixed|fix|run|ran|started|start|implemented|implement|edited|edit|updated|update|written|write|created|create|sent|send|done|do|executed|execute|touched|touch|finished|finish)";
const ADMITS_WORK_NOT_DONE = new RegExp(
  String.raw`(?:^|[^\p{L}'’])(?:i\s+(?:have|had|did)\s+not|i\s+(?:haven['’]?t|hadn['’]?t|didn['’]?t))\s+(?:yet\s+|actually\s+|really\s+)?${WORK_DONE_VERB}(?!\p{L})|(?:^|[^\p{L}])(?:not|nothing)\s+(?:(?:has|have|was|were)\s+)?(?:been\s+)?(?:applied|changed|fixed|implemented|done|sent|started|edited|updated)\s+yet(?!\p{L})|(?:^|[^\p{L}])(?:ainda\s+)?(?:não|nao)\s+(?:fiz|apliquei|corrigi|executei|rodei|enviei|alterei|implementei|mudei|editei|atualizei|criei|terminei|comecei)(?!\p{L})|(?:^|[^\p{L}])ainda\s+(?:não|nao)\s+(?:foi|foram|está|esta|estão|estao)\s+(?:feit|aplicad|corrigid|enviad|alterad|implementad)`,
  "iu",
);

const TALKS_ABOUT_WORK =
  /(?:i['’]ll|i\s+will|let\s+me|i['’]m\s+going\s+to|i\s+am\s+going\s+to)\s+(?:now\s+|first\s+|quickly\s+)?(?:explain|walk\s+you|summari[sz]e|recap|clarify|break\s+(?:it\s+|this\s+)?down|describe|outline|show\s+you|answer|be\s+(?:honest|brief|clear|direct))(?!\p{L})/iu;
const STILL_OPEN = /(?:^|[^\p{L}])(?:yet|ainda)(?!\p{L})/iu;

const JAPANESE_KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const ZH_NOW =
  "(?:现在|現在|马上|馬上|立即|立刻|这就|這就|正在|正要|继续|繼續|接着|接著|接下来|接下來|下一步[：:]?|下面|开始|開始)";
const ZH_ADVERB = `(?:${ZH_NOW}|先|再|来|來|去|会|會|将|將|要|就|打算|准备|準備|重新|直接|尽快|盡快|[帮幫为為给給][你您])`;
const ZH_ACTION = String.raw`(?!\s*(?:${ZH_ADVERB}\s*)*(?:[不没沒等待是有在能可的很都还還只已需应應时時你您们們好说說讲講想]|通知|告诉|告訴|提醒|解释|解釋|介绍|介紹|总结|總結|建议|建議|推荐|推薦|认为|認為|觉得|覺得|记住|記住|记得|記得|保持|避免|一直|一切|随时|隨時|尽力|盡力|尽量|盡量|运行正常|運行正常|行(?!动|動)))(?![^，,]{0,4}(?:了(?!解)|过(?!程)|過(?!程)|完(?!整|善)))\s*\p{L}`;
const ZH_CLAUSE_START = String.raw`(?:^|[，,、：:\s])`;
const ZH_PROMISES_WORK = new RegExp(
  String.raw`(?<!要|希望|想)我(?:这边|這邊)?\s*(?:(?:${ZH_ADVERB}\s*)+${ZH_ACTION}|\p{Script=Han}{1,2}一下)|(?<![要想你您能会會]|希望)[让讓]我\s*(?:${ZH_ADVERB}\s*)*${ZH_ACTION}|${ZH_CLAUSE_START}(?:${ZH_NOW}\s*(?:${ZH_ADVERB}\s*)*${ZH_ACTION}|先\p{Script=Han}{1,3}一下)`,
  "u",
);
const ZH_STARTS_WITH_WORK = new RegExp(
  String.raw`^(?:(?:好|没问题|沒問題|收到|明白|了解|行|嗯|抱歉|对不起|對不起)[^，,。！!]{0,3}[，,。！!]\s*)?先${ZH_ACTION}`,
  "u",
);
const ZH_ADMITS_WORK_NOT_DONE =
  /(?<![你您][^，,]{0,6})(?:还没|還沒|尚未|仍未|还未|還未)有?(?:开始|開始|真正|实际|實際|全部|完全|被)*(?:创建|創建|建立|添加|设置|設置|设定|設定|配置|运行|運行|执行|執行|进行|進行|测试|測試|修复|修復|修改|解决|解決|更新|编写|編寫|写|寫|安装|安裝|生成|处理|處理|部署|启动|啟動|提交|完成|打开|打開|检查|檢查|核对|核對|查|看|跑|做|改|发|發|动手|動手|开始|開始)/u;
const ZH_CONDITION =
  /如果|如需|若|要是|只要|一旦|除非|的话|的話|(?<![稍等])[等待](?!等)|确认|確認|同意|批准|授权|授權|回复|回覆|[请請](?!稍)|明天|后天|後天|以后|以後|稍后|稍後|晚点|晚點|下次|下周|下週/u;
const ZH_ASKS_USER =
  /[请請][你您]?先?(?:告诉|告訴|确认|確認|提供|回复|回覆|选择|選擇|决定|決定|登录|登錄|登入|授权|授權|发|發|补充|補充)|(?<!稍)[等待][你您]|[你您](?:确认|確認|同意|批准|回复|回覆)[后後之]|[吗嗎呢][。.!！\s]*$/u;

function leavesChineseWorkUndone(sentence: string): boolean {
  if (ZH_ASKS_USER.test(sentence)) return false;
  if (ZH_ADMITS_WORK_NOT_DONE.test(sentence)) return true;
  const promise = ZH_PROMISES_WORK.exec(sentence);
  return promise !== null && !ZH_CONDITION.test(sentence.slice(0, promise.index));
}

interface ClosingParts {
  earlier: string[];
  closing: string[];
  questionBeforeList: string | null;
}

function closingParts(plain: string): ClosingParts {
  const lines = plain.split("\n");
  const blank = (line: string | undefined) => (line ?? "").trim().length === 0;
  let end = lines.length;
  while (end > 0 && (LIST_ITEM.test(lines[end - 1] ?? "") || blank(lines[end - 1]))) end -= 1;
  let start = end;
  while (start > 0 && !blank(lines[start - 1])) start -= 1;
  const items = lines
    .slice(end)
    .filter((line) => LIST_ITEM.test(line))
    .map((line) => line.replace(LIST_ITEM, ""));
  const intro = lines[end - 1];
  const introduced =
    intro !== undefined && items[0] !== undefined ? [`${intro.replace(/[:：]\s*$/u, "")} ${items[0]}`] : [];
  const sentences = lines
    .slice(start, end)
    .join("\n")
    .split(/(?<=[.!…])\s+|(?<=[。！；])|\n+/u)
    .filter((sentence) => !blank(sentence));
  return {
    earlier: sentences.slice(0, -1),
    closing: [...sentences.slice(-1), ...items, ...introduced],
    questionBeforeList: intro !== undefined && items.length > 0 && /[?？]/u.test(intro) ? intro.trim() : null,
  };
}

function withoutMarkup(text: string): string {
  return text.replace(/^(\s*)\*\s+/gmu, "$1- ").replace(/[*_`>#¡]/g, "");
}

export function asksAboveClosingList(answer: string | undefined): boolean {
  const { questionBeforeList } = closingParts(withoutMarkup((answer ?? "").replace(CODE, "code")));
  const line = questionBeforeList ?? "";
  const marks = [...line.matchAll(ENDS_QUESTION)].map(({ index }) => index + 1);
  return marks.some(
    (mark, at) =>
      !ASKS_TO_CONTINUE.test(line.slice(marks[at - 1] ?? 0, mark).trim()) &&
      !ANSWERS_YES_OR_NO.test(line.slice(mark, marks[at + 1])),
  );
}

export function leavesWorkUndone(answer: string | undefined): boolean {
  const text = answer?.trim() ?? "";
  if (text.length === 0 || text.length > UNDONE_WORK_ANSWER_MAX) return false;
  const plain = withoutMarkup(text).replace(FUTURE_CHECK_IN, "").trimEnd().replace(NOTHING_FROM_USER, "");
  if (REPORTS_BLOCK.test(plain)) return true;
  if (waitsForUser(answer)) return false;
  const { earlier, closing, questionBeforeList } = closingParts(plain);
  if (questionBeforeList !== null) return false;
  const sentences = [...earlier, ...closing];
  if (
    !JAPANESE_KANA.test(plain) &&
    !closing.some((sentence) => ZH_ASKS_USER.test(sentence)) &&
    (ZH_STARTS_WITH_WORK.test(plain) || sentences.some(leavesChineseWorkUndone))
  )
    return true;
  if (
    !PORTUGUESE_WORDS.test(plain) &&
    !closing.some((sentence) => ES_ASKS_USER.test(sentence)) &&
    (closing.some(leavesSpanishWorkUndone) ||
      earlier.some((sentence) => leavesSpanishWorkUndone(sentence) && !ES_TALKS_ABOUT_WORK.test(sentence)))
  )
    return true;
  const admitsOpenWork = (sentence: string) => ADMITS_WORK_NOT_DONE.test(sentence) && STILL_OPEN.test(sentence);
  return (
    closing.some((sentence) => PROMISES_WORK.test(sentence) || admitsOpenWork(sentence)) ||
    earlier.some(
      (sentence) => (PROMISES_WORK.test(sentence) && !TALKS_ABOUT_WORK.test(sentence)) || admitsOpenWork(sentence),
    )
  );
}

interface ContinuationCount {
  current: number;
  limit: number;
  last: boolean;
}

interface FailedTurnInput {
  agentId: string;
  taskId: string | null;
  deliveryIds: readonly string[];
  plan: ConversationPlan | null;
  earlierPlan: ConversationPlan | null;
  briefedThread?: boolean;
}

interface Chain {
  deliveryIds: ReadonlySet<string>;
  count: number;
  kind: ContinuationKind;
  shown: ContinuationCount;
  idleTurns: number;
  answer: string;
  gap: string | null;
  earlierGaps: readonly string[];
  final?: true;
  elseStops?: true;
  failureContinued: boolean;
  plan: ConversationPlan | null;
  openSteps: string;
  earlierSteps: ReadonlySet<string>;
  evidence: ReadonlySet<string>;
  origin?: string | undefined;
  briefedThread?: true;
  replaces?: StepContinuationKind;
  answerHidden?: true;
  request?: AcknowledgedRequest;
  routineRun?: true;
}

function laneKey(agentId: string, taskId: string | null): string {
  return taskId === null ? agentId : `${agentId}\u0000${taskId}`;
}

const stepKey = (step: ConversationPlanStep) => JSON.stringify([step.text, step.status]);

function openSteps(plan: ConversationPlan, earlierSteps: ReadonlySet<string>): ConversationPlanStep[] {
  return plan.steps.filter((step) => step.status !== "completed" && !earlierSteps.has(stepKey(step)));
}

export type TurnPlanMark = "cleared" | "untracked";

const NO_OPEN_STEPS: ConversationPlan = { explanation: null, steps: [] };

export function continuationPlan(
  plan: ConversationPlan | null,
  mark: TurnPlanMark | undefined,
): ConversationPlan | null {
  return mark === "untracked" || (mark === "cleared" && plan === null) ? NO_OPEN_STEPS : plan;
}

export function usedToolsInRecentRequests(messages: readonly ConversationMessage[]): boolean {
  let userRequests = 0;
  let newerIsUser = false;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const fromUser = message?.author === "user";
    if (fromUser && !newerIsUser) {
      userRequests += 1;
      if (userRequests === 2) return false;
    }
    newerIsUser = fromUser;
    if (message?.trace?.steps.some((step) => step.kind === "tool")) return true;
  }
  return false;
}

export function earlierPlanOf(
  messages: readonly ConversationMessage[],
  turnId: string,
  waitedForUser: (planTurnId: string) => boolean,
): ConversationPlan | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message === undefined || message.turnId === turnId) continue;
    if (isPlanStoppedNotice(message)) return null;
    if (message.itemType === CONVERSATION_PLAN_ITEM_TYPE)
      return message.turnId !== undefined && waitedForUser(message.turnId) ? null : (message.plan ?? null);
  }
  return null;
}

export class PlanContinuation {
  readonly #chains = new Map<string, Chain>();
  readonly #originCounts = new Map<string, number>();

  consider(input: {
    agentId: string;
    taskId: string | null;
    deliveryIds: readonly string[];
    plan: ConversationPlan | null;
    earlierPlan: ConversationPlan | null;
    answer: string | undefined;
    finishCheck: FinishCheckMode;
    nextStep: boolean;
    checkFirst: boolean;
    checkPlan: boolean;
    ownWait: boolean;
    origin?: string | undefined;
    worked: boolean;
    evidence: readonly (string | null)[];
    briefedThread: boolean;
  }): ({ kind: ContinuationKind } & ContinuationCount) | typeof STOPPED | FinishCheckPending | null {
    const key = laneKey(input.agentId, input.taskId);
    const previous = this.#chains.get(key);
    this.#chains.delete(key);
    const chained =
      previous !== undefined && input.deliveryIds.some((deliveryId) => previous.deliveryIds.has(deliveryId));
    const plan = input.plan ?? (chained ? previous.plan : null);
    const earlierSteps = chained
      ? previous.earlierSteps
      : new Set(
          (input.earlierPlan?.steps ?? []).filter((step) => step.status !== "completed").map((step) => stepKey(step)),
        );
    const count = chained ? previous.count : this.#originCount(key, input.origin);
    const open = plan ? openSteps(plan, earlierSteps) : [];
    const openSignature = JSON.stringify(open.map(stepKey));
    const answer = input.answer?.trim() ?? "";
    const earlierEvidence = chained ? previous.evidence : new Set<string>();
    const turnEvidence = input.evidence;
    const repeatsEvidence =
      chained &&
      previous.kind === "finishCheck" &&
      turnEvidence.length > 0 &&
      turnEvidence.every((key) => key !== null && earlierEvidence.has(key));
    const worked = input.worked && !repeatsEvidence;
    const evidence = new Set([...earlierEvidence, ...turnEvidence.filter((key) => key !== null)]);
    const stepsMoved = chained && previous.openSteps !== openSignature;
    const progressed = stepsMoved || (worked && !(chained && answer.length > 0 && previous.answer === answer));
    const idleTurns = progressed ? 0 : (chained ? previous.idleTurns : 0) + 1;
    const mayRepeat = idleTurns <= IDLE_TURN_LIMIT;
    const earlierGaps = chained ? previous.earlierGaps : [];
    const mode = input.finishCheck;
    const base = {
      deliveryIds: new Set(input.deliveryIds),
      count,
      idleTurns,
      answer,
      gap: null,
      earlierGaps,
      failureContinued: chained ? previous.failureContinued : false,
      plan,
      openSteps: openSignature,
      earlierSteps,
      evidence,
      origin: input.origin,
      ...(input.briefedThread === true ? { briefedThread: true as const } : {}),
    };
    const checkAtLimit = (): FinishCheckPending | null => {
      if (!chained || mode === "no") return null;
      this.#keep(key, { ...base, kind: "finishCheck", shown: previous.shown, final: true });
      return { kind: "check", continuations: count, earlierGaps };
    };
    const checkBefore = (replaces: StepContinuationKind, elseStops = false): FinishCheckPending => {
      const step = { replaces, ...(elseStops ? { elseStops: true as const } : {}) };
      this.#keep(key, { ...base, kind: "finishCheck", shown: this.#shown(count, idleTurns), ...step });
      return {
        kind: "check",
        continuations: count,
        earlierGaps,
        ...step,
        openSteps: open.map((step) => step.text),
      };
    };
    const stopUnlessUserMustAct = () => (input.checkPlan ? checkBefore("plan", true) : STOPPED);
    const timing = nextStepTiming(input.answer);
    if (
      chained &&
      previous.kind === "finishCheck" &&
      !worked &&
      open.length === 0 &&
      answer.length > 0 &&
      timing === null
    )
      return checkAtLimit();
    if (count >= CONTINUATION_LIMIT)
      return chained && open.length > 0 && !input.ownWait ? stopUnlessUserMustAct() : checkAtLimit();
    let kind: StepContinuationKind;
    if (open.length > 0 && mode !== "only") {
      const afterPlanStep =
        chained && previous.kind !== "nextStep" && (previous.kind !== "finishCheck" || previous.replaces === "plan");
      if (afterPlanStep && !progressed) return stopUnlessUserMustAct();
      kind = "plan";
    } else if (
      mode !== "only" &&
      input.nextStep &&
      mayRepeat &&
      (timing === "now" || (timing === "unclear" && mode === "no"))
    )
      kind = "nextStep";
    else if (mode !== "no" && mayRepeat) {
      this.#keep(key, { ...base, kind: "finishCheck", shown: this.#shown(count, idleTurns) });
      return { kind: "check", continuations: count, earlierGaps };
    } else return checkAtLimit();
    if (input.checkFirst || (kind === "plan" && input.checkPlan)) return checkBefore(kind);
    const shown = this.#shown(count, kind === "plan" ? 0 : idleTurns);
    this.#keep(key, { ...base, count: count + 1, kind, shown });
    return { kind, ...shown };
  }

  considerRoutineRun(input: {
    agentId: string;
    taskId: string | null;
    deliveryIds: readonly string[];
    plan: ConversationPlan | null;
    answer: string;
    worked: boolean;
  }): FinishCheckPending | null {
    const key = laneKey(input.agentId, input.taskId);
    const kept = this.#chains.get(key);
    this.#chains.delete(key);
    const previous = input.deliveryIds.some((id) => kept?.deliveryIds.has(id)) ? kept : undefined;
    const plan = input.plan ?? previous?.plan ?? null;
    const open = plan ? openSteps(plan, new Set()) : [];
    if (open.length === 0) return null;
    const openSignature = JSON.stringify(open.map(stepKey));
    const count = previous?.count ?? 0;
    const idle = previous !== undefined && !input.worked && previous.openSteps === openSignature;
    const earlierGaps = previous?.earlierGaps ?? [];
    this.#keep(key, {
      deliveryIds: new Set(input.deliveryIds),
      count,
      kind: "finishCheck",
      shown: this.#shown(count, 0, ROUTINE_RUN_LIMIT),
      idleTurns: 0,
      answer: input.answer,
      gap: null,
      earlierGaps,
      ...(idle || count >= ROUTINE_RUN_LIMIT ? { final: true as const } : {}),
      failureContinued: false,
      plan,
      openSteps: openSignature,
      earlierSteps: new Set(),
      evidence: new Set(),
      routineRun: true,
    });
    return { kind: "check", continuations: count, earlierGaps };
  }

  routineDeliveryOf(agentId: string, taskId: string): string | null {
    const chain = this.#chains.get(laneKey(agentId, taskId));
    return chain?.routineRun ? ([...chain.deliveryIds][0] ?? null) : null;
  }

  #originCount(key: string, origin: string | undefined): number {
    return origin === undefined ? 0 : (this.#originCounts.get(`${key}\u0000${origin}`) ?? 0);
  }

  #keep(key: string, chain: Chain): void {
    this.#chains.set(key, chain);
    if (chain.origin === undefined) return;
    const originKey = `${key}\u0000${chain.origin}`;
    this.#originCounts.delete(originKey);
    this.#originCounts.set(originKey, chain.count);
    const oldest = this.#originCounts.keys().next().value;
    if (this.#originCounts.size > ORIGIN_COUNTS_KEPT && oldest !== undefined) this.#originCounts.delete(oldest);
  }

  afterFinishCheck(
    agentId: string,
    taskId: string | null,
    gap: string,
  ): ({ kind: ContinuationKind } & ContinuationCount) | typeof LIMIT_REACHED | typeof STOPPED | null {
    const key = laneKey(agentId, taskId);
    const chain = this.#chains.get(key);
    if (chain?.kind !== "finishCheck" || chain.gap !== null || chain.final) {
      this.#chains.delete(key);
      if (chain?.final) return chain.routineRun ? STOPPED : LIMIT_REACHED;
      return null;
    }
    const shown = chain.routineRun ? chain.shown : this.#shown(chain.count, chain.idleTurns);
    this.#keep(key, {
      ...chain,
      count: chain.count + 1,
      gap,
      earlierGaps: [...chain.earlierGaps, gap],
      shown,
    });
    return { kind: "finishCheck", ...shown };
  }

  continueReplacedStep(
    agentId: string,
    taskId: string | null,
  ): ({ kind: StepContinuationKind } & ContinuationCount) | typeof STOPPED | null {
    const key = laneKey(agentId, taskId);
    const chain = this.#chains.get(key);
    if (chain?.replaces === undefined || chain.gap !== null) return null;
    if (chain.elseStops) {
      this.#chains.delete(key);
      return STOPPED;
    }
    const { replaces: kind, ...rest } = chain;
    const shown = this.#shown(chain.count, kind === "plan" ? 0 : chain.idleTurns);
    this.#keep(key, { ...rest, kind, count: chain.count + 1, shown });
    return { kind, ...shown };
  }

  waitsForCheck(agentId: string, taskId: string | null): boolean {
    const chain = this.#chains.get(laneKey(agentId, taskId));
    return chain?.kind === "finishCheck" && chain.gap === null;
  }

  afterFailedCompaction(input: FailedTurnInput): ({ kind: ContinuationKind } & ContinuationCount) | null {
    return this.#afterFailure("compaction", input);
  }

  afterProviderExit(input: FailedTurnInput): ({ kind: ContinuationKind } & ContinuationCount) | null {
    return this.#afterFailure("providerExit", input);
  }

  continueAcknowledged(
    agentId: string,
    taskId: string | null,
    deliveryId: string,
    request: AcknowledgedRequest,
  ): { kind: ContinuationKind } & ContinuationCount {
    const shown = { current: 1, limit: 1, last: true };
    this.#chains.set(laneKey(agentId, taskId), {
      deliveryIds: new Set([deliveryId]),
      count: 1,
      kind: "acknowledged",
      shown,
      idleTurns: 0,
      answer: "",
      gap: null,
      earlierGaps: [],
      failureContinued: false,
      plan: null,
      openSteps: "[]",
      earlierSteps: new Set(),
      evidence: new Set(),
      request,
    });
    return { kind: "acknowledged", ...shown };
  }

  #afterFailure(
    kind: "compaction" | "providerExit",
    input: FailedTurnInput,
  ): ({ kind: ContinuationKind } & ContinuationCount) | null {
    const key = laneKey(input.agentId, input.taskId);
    const previous = this.#chains.get(key);
    this.#chains.delete(key);
    const chained =
      previous !== undefined && input.deliveryIds.some((deliveryId) => previous.deliveryIds.has(deliveryId));
    const count = chained ? previous.count : 0;
    if (count >= CONTINUATION_LIMIT || (chained && previous.failureContinued)) return null;
    const plan = input.plan ?? (chained ? previous.plan : null);
    const earlierSteps = chained
      ? previous.earlierSteps
      : new Set(
          (input.earlierPlan?.steps ?? []).filter((step) => step.status !== "completed").map((step) => stepKey(step)),
        );
    const shown = { current: 1, limit: 1, last: true };
    this.#chains.set(key, {
      deliveryIds: new Set(input.deliveryIds),
      count: count + 1,
      kind,
      shown,
      idleTurns: chained ? previous.idleTurns : 0,
      answer: chained ? previous.answer : "",
      gap: null,
      earlierGaps: chained ? previous.earlierGaps : [],
      failureContinued: true,
      plan,
      openSteps: JSON.stringify((plan ? openSteps(plan, earlierSteps) : []).map(stepKey)),
      earlierSteps,
      evidence: chained ? previous.evidence : new Set(),
      ...(input.briefedThread === true ? { briefedThread: true as const } : {}),
    });
    return { kind, ...shown };
  }

  claim(agentId: string, taskId: string | null, deliveryId: string, othersQueued: boolean): string | null {
    const key = laneKey(agentId, taskId);
    const chain = this.#chains.get(key);
    if (!chain?.deliveryIds.has(deliveryId) || (othersQueued && chain.kind !== "acknowledged")) {
      this.#chains.delete(key);
      return null;
    }
    if (chain.request) return acknowledgedRequestContinuationPrompt(chain.request);
    const briefed = chain.briefedThread === true;
    const answerShown = chain.answerHidden !== true;
    if (chain.kind === "compaction") return compactionContinuationPrompt(briefed);
    if (chain.kind === "providerExit") return providerExitContinuationPrompt();
    if (chain.routineRun && chain.gap !== null && chain.plan)
      return routineRunContinuationPrompt(chain.gap, openSteps(chain.plan, chain.earlierSteps), chain.shown);
    if (chain.kind === "finishCheck" && chain.gap !== null)
      return finishCheckContinuationPrompt(chain.gap, chain.shown, briefed, answerShown && chain.answer.length > 0);
    return chain.kind === "plan" && chain.plan
      ? planContinuationPrompt(openSteps(chain.plan, chain.earlierSteps), chain.shown, briefed, answerShown)
      : nextStepContinuationPrompt(chain.shown, briefed, answerShown);
  }

  hideAnswer(agentId: string, taskId: string | null): void {
    const chain = this.#chains.get(laneKey(agentId, taskId));
    if (chain) chain.answerHidden = true;
  }

  mayEndEmpty(agentId: string, taskId: string | null): boolean {
    const kind = this.#chains.get(laneKey(agentId, taskId))?.kind;
    return kind === "plan" || kind === "nextStep";
  }

  #shown(count: number, idleTurns: number, limit = CONTINUATION_LIMIT): ContinuationCount {
    const current = count + 1;
    return { current, limit, last: current >= limit || idleTurns >= IDLE_TURN_LIMIT };
  }

  cancel(agentId: string, taskId?: string | null): void {
    if (taskId !== undefined) {
      this.#chains.delete(laneKey(agentId, taskId));
      return;
    }
    for (const key of [...this.#chains.keys()])
      if (key === agentId || key.startsWith(`${agentId}\u0000`)) this.#chains.delete(key);
  }

  dispose(): void {
    this.#chains.clear();
    this.#originCounts.clear();
  }
}
