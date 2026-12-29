interface PromiseWording {
  promise: RegExp;
  detail: RegExp;
  requestedObject: RegExp;
  notNow: RegExp;
}

const wording = (pattern: string) => new RegExp(pattern, "iu");
const word = (pattern: string) => wording(String.raw`(?<![\p{L}'’])(?:${pattern})(?![\p{L}'’])`);
const oneOf = (words: string) => `(?:${words.trim().split(/\s+/u).join("|")})`;

const EN_VERBS = `
  publish post repost upload send email submit share deliver prepare draft compose write rewrite design sketch draw
  build rebuild create generate produce edit update fix repair correct change adjust add remove delete rename move copy
  sort organize clean merge combine convert translate transcribe summarize research investigate search analyze analyse
  compare review inspect check verify test debug refactor implement code install configure deploy download fetch open
  read collect gather extract list count calculate schedule book fill format finish complete start begin
  tidy label total audit outline
`;
const EN_WORK = String.raw`(?:${oneOf(EN_VERBS)}|run(?!\s+(?:out|late|into))|set\s+up|put\s+together|work\s+on|take\s+(?:a\s+look|care)|look\s+(?:into|at|for|up|through)|go\s+through|pull(?!\s+out)|use\s.*\sto\s+${oneOf(EN_VERBS)})(?!\p{L})`;
const EN_LEAD = String.raw`(?:(?:now|next|first|then)\s+)?(?:i['’]ll|i\s+will|let\s+me|(?:i['’]m|i\s+am)\s+(?:(?:now|just)\s+)?(?:going|about)\s+to)\s+(?:(?:now|first|next|then|also|just|quickly|immediately|go\s+ahead\s+and)\s+)*`;

const PT_VERBS = `
  publicar postar enviar mandar subir compartilhar entregar preparar elaborar redigir escrever reescrever desenhar
  criar gerar produzir montar construir fazer editar atualizar corrigir consertar arrumar ajustar alterar adicionar
  incluir remover apagar renomear mover copiar ordenar organizar limpar juntar converter traduzir transcrever resumir
  pesquisar investigar buscar procurar analisar comparar revisar verificar conferir checar testar depurar refatorar
  implementar programar instalar configurar implantar baixar abrir ler coletar reunir extrair listar contabilizar
  calcular agendar reservar preencher formatar finalizar concluir começar iniciar localizar
`;
const PT_ENDINGS = { ar: "á", er: "ê", ir: "i" } as const;
const isPtEnding = (ending: string): ending is keyof typeof PT_ENDINGS => ending in PT_ENDINGS;
const ptWithObject = (verb: string) => {
  const ending = verb.slice(-2);
  return isPtEnding(ending) ? `${verb.slice(0, -2)}${PT_ENDINGS[ending]}-l[oa]s?` : verb;
};
const PT_INFINITIVE = oneOf(PT_VERBS);
const PT_WORK = String.raw`(?:${PT_INFINITIVE}|${oneOf(PT_VERBS.trim().split(/\s+/u).map(ptWithObject).join(" "))}|cuidar\s+d\p{L}+|dar\s+uma\s+olhada|usar\s.*\spara\s+${PT_INFINITIVE})(?!\p{L})`;

const ES_VERBS = `
  publicar postear enviar mandar subir compartir entregar preparar elaborar redactar escribir reescribir diseñar dibujar
  crear generar producir montar construir hacer editar actualizar corregir arreglar ajustar cambiar añadir agregar
  incluir eliminar borrar renombrar mover copiar ordenar organizar limpiar combinar convertir traducir transcribir
  resumir investigar buscar analizar comparar revisar verificar comprobar probar depurar refactorizar implementar
  programar instalar configurar desplegar descargar abrir leer recopilar reunir extraer listar calcular agendar
  reservar rellenar formatear terminar completar empezar comenzar iniciar localizar
`;
const ES_INFINITIVE = `${oneOf(ES_VERBS)}(?:l[oae]s?)?`;

const MONTHS =
  "january|february|march|april|may|june|july|august|september|october|november|december|janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|enero|febrero|marzo|mayo|junio|julio|septiembre|octubre|noviembre|diciembre";
const WEEKDAYS =
  "(?:mon|tues|wednes|thurs|fri|satur|sun)day(?:s|['’]s)?|segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo|lunes|martes|mi[ée]rcoles|jueves|viernes";
const TIME_UNITS =
  "(?:minute|hour|day|week|month|year|minuto|hora|dia|día|semana|ano|año)s?|m[eê]s|meses|daily|regularly|diariamente|semanalmente";
const APPROVAL = String.raw`approv\p{L}*|confirm\p{L}*|permission|go-ahead|aprova\p{L}*|autoriz\p{L}*|permiss\p{L}*|aproba\p{L}*|aprueb\p{L}*|permiso`;
const ALWAYS_NOT_NOW = `${MONTHS}|${WEEKDAYS}|${TIME_UNITS}|${APPROVAL}`;

const LANGUAGES: readonly PromiseWording[] = [
  {
    promise: wording(String.raw`^(?:${EN_LEAD}${EN_WORK}|(?:i['’]m|i\s+am)\s+(?:now\s+)?starting\s+(?:on|with)\s)`),
    detail: wording(
      String.raw`^(?:using|keeping|focusing|starting|beginning|following|grouping|covering|including|without|with\s+(?:an?|its))\s`,
    ),
    requestedObject:
      /\s+(?:that\s+|which\s+)?you(?:['’]ve|\s+have)?\s+(?:sent|gave|shared|attached|asked|described|requested|wanted|need|want|provided)(?!\p{L})(?:\s+(?:me|for))?/giu,
    notNow: word(
      String.raw`${ALWAYS_NOT_NOW}|and(?!\s+(?:then\s+)?(?:${EN_WORK}|(?:report|note|keep|suggest|let\s+you|tell\s+you)(?!\p{L})))|or|if|when|once|after|unless|until|whenever|as\s+soon|before|upon|provided|pending|subject\s+to|later|tomorrow|today|tonight|overnight|morning|afternoon|evening|night|noon|midnight|dawn|dusk|lunchtime|lunch|quarter|half|times?|weekend|on\s+(?:schedule|request|demand)|depending|end\s+of|within|during|while|soon|shortly|eventually|sometime|always|only|as\s+long\s+as|assuming|in\s+case|except|next\s+(?!i['’\s]|${EN_WORK})\p{L}+|from\s+now|going\s+forward|(?:in\s+)?(?:the\s+)?future|in\s+an?\s+\p{L}+|given|at\s+some\s+point|in\s+due\s+course|at\s+(?:launch|the\s+(?:start|beginning|end|next))|ahead(?!\s+and\s)|(?:at|by|around|past)\s+(?:\p{L}+teen|twenty|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)|spring|summer|autumn|winter|your\s+(?:ok|okay|consent|blessing|sign-off|go|word|say)|instead|is|are|was|were|be|been|has|had|does|did|\p{L}+n['’]t|cannot|can|could|should|would|no|not|never|nothing|none|works?|worked|fail\p{L}*|br[eo]k\p{L}*|down|missing|needs?|needed|already|found|crash\p{L}*|passed|finished|expired|returns?|causes?|loses?`,
    ),
  },
  {
    promise: wording(
      String.raw`^(?:(?:agora|já|então|primeiro)\s+)?(?:eu\s+)?(?:(?:vou|irei)\s+(?:(?:agora(?:\s+mesmo)?|já|primeiro|então)\s+)*(?:(?:te|lhe|me|os?|as?)\s+)?${PT_WORK}|${PT_INFINITIVE}ei(?!\p{L}))`,
    ),
    detail: wording(
      String.raw`^(?:usando|mantendo|focando|começando|incluindo|seguindo|preservando|priorizando|sem|com\s+uma?)\s`,
    ),
    requestedObject: /\s+que\s+(?:você|vc|voce)\s+(?:me\s+)?\p{L}+(?!\p{L})/giu,
    notNow: word(
      String.raw`${ALWAYS_NOT_NOW}|e(?=\s)(?!\s+(?:depois\s+)?${PT_WORK})|ou|que|se|quando|cando|caso|enquanto|assim\s+que|logo\s+que|até|após|depois(?!\s+${PT_WORK})|antes|mediante|hoje|manhã|tarde|noite|madrugada|amanhã|meio-dia|fim|final|in[íi]cio|futuro|lançamento|prazo|pouco|(?:outro|algum|segundo)\s+momento|a\s+pedido|demanda|dependendo|menos|logo|em\s+breve|daqui|durante|desde|contanto|supondo|sempre|só|somente|apenas|posteriormente|próxim[ao]|a\s+partir|em\s+diante|toda\s+vez|(?:às?|pelas?)\s+(?:treze|quatorze|catorze|quinze|deze(?:sseis|ssete)|deza(?:sseis|ssete|nove)|dezoito|dezenove|vinte|uma|duas|três|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)|ao\s+(?:\p{L}+[aeiô]r|t[ée]rmino|fim|final)|em\s+seguida\s+(?:a|à|ao)|hor[áa]rio|v[ée]spera|findo|primavera|ver[ãa]o|outono|inverno|cada\s+vez|aval|sinal\s+verde|seu\s+ok|conforme|em\s+vez|é|são|era|está|estão|foi|foram|tem|têm|há|não|nada|nenhuma?|nunca|pode|podem|falh\p{L}*|falta[m]?|precisa[m]?|expir\p{L}*|quebrad[oa]|\p{L}{2,}(?:aram|eram|iram)`,
    ),
  },
  {
    promise: wording(
      String.raw`^(?:(?:ahora(?:\s+mismo)?|ya|primero)\s+)?(?:yo\s+)?(?:voy\s+a\s+(?:${ES_INFINITIVE}|usar\s.*\spara\s+${ES_INFINITIVE})|${ES_INFINITIVE}é)(?!\p{L})`,
    ),
    detail: wording(
      String.raw`^(?:usando|manteniendo|empezando|comenzando|incluyendo|siguiendo|priorizando|sin|con\s+una?)\s`,
    ),
    requestedObject: /\s+que\s+(?:me|nos)\s+\p{L}+(?!\p{L})/giu,
    notNow: word(
      String.raw`${ALWAYS_NOT_NOW}|y(?!\s+(?:luego\s+)?${ES_INFINITIVE}(?!\p{L}))|o|que|si|cuando|en\s+cuanto|apenas|una\s+vez|mientras|hasta|tras|después|luego(?!\s+${ES_INFINITIVE}(?!\p{L}))|antes|previ[oa]|hoy|mañana|tarde|noche|madrugada|mañanas|tardes|noches|mediodía|medianoche|fin|final|inicio|comienzo|futuro|lanzamiento|plazo|rato|(?:otro|alg[úu]n)\s+momento|petici[óo]n|demanda|dependiendo|tu\s+ok|pronto|durante|suponiendo|en\s+caso|siempre|s[oó]lo|solamente|posteriormente|próxim[ao]|a\s+partir|en\s+adelante|desde|cada\s+vez|al\s+(?:\p{L}+[aeií]r|t[ée]rmino|cierre)|(?:a|sobre)\s+las?\s+(?:trece|catorce|quince|dieci\p{L}+|veint\p{L}+|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)|horario|v[íi]spera|primavera|verano|otoño|invierno|visto\s+bueno|luz\s+verde|conforme|en\s+vez|en\s+lugar|es|son|era|está|están|fue|fueron|tiene|tienen|hay|no|nada|ning[uú]na?|nunca|he|ha|han|puede|pueden|fall\p{L}*|falta[n]?|necesita[n]?|caduc\p{L}*|rot[oa]|\p{L}+(?:ó|aron|ieron)`,
    ),
  },
];

const JOINED_PROMISE = /\s+(?:and|e|y)\s+(?:(?:then|depois|luego)\s+)?(?=(?:i['’]ll|i\s+will|vou|irei|voy)\s)/iu;
const ACCEPTS_TASK =
  /^(?:i\s+accept|(?:eu\s+)?(?:assumo|aceito)|acepto|asumo)\s+(?:the|this|your|a|esta?|essa?|sua|la|el|tu)\s+(?:task|request|job|work|tarefa|pedido|trabalho|tarea|petici[oó]n|solicitud|trabajo)$/iu;

const startsNow = (part: string, { requestedObject, notNow }: PromiseWording) => {
  const own = part.replace(requestedObject, "");
  return !/\d/u.test(own) && !notNow.test(own);
};

export function promisesOnlyWork(clause: string): boolean {
  return clause
    .split(JOINED_PROMISE)
    .every(
      (part) =>
        ACCEPTS_TASK.test(part) ||
        LANGUAGES.some((language) => language.promise.test(part) && startsNow(part, language)),
    );
}

export function describesPromisedWork(clause: string): boolean {
  return LANGUAGES.some((language) => language.detail.test(clause) && startsNow(clause, language));
}
