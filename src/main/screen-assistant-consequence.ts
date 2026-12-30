const consequential =
  /\b(?:send(?:s|ing)?|submit(?:s|ting)?|publish(?:es|ing)?|post(?:ing)?|transfer(?:ring)?|checkout|purchas(?:es?|ing)|pay(?:s|ment|ing)?|buy(?:s|ing)?|delet(?:es?|ing)|trash|overwrit(?:es?|ing)|install(?:s|ing)?|grant(?:ing)?|invit(?:e|ing)|upload(?:ing)?|share|sign out|log out)\b/iu;

const consequentialNoun =
  /\b(?:the|a|an|this|that|these|those|my|your|our|their|his|her|its|first|last|next|new|top|latest)\s+post\b(?!\s+(?:button|icon|key|option|command|now)\b)|\bshare\s+(?:menu|dialog|sheet|panel)\b/giu;

const FINAL_LABELS = `
  place order|order now|book|book now|subscribe|donate|withdraw|remove|erase|discard|merge|merge pull request|approve|confirm|authorize|authorise
  senden|absenden|abschicken|löschen|entfernen|verwerfen|kaufen|jetzt kaufen|bezahlen|zahlungspflichtig bestellen|bestellen|jetzt bestellen|buchen|abonnieren|spenden|veröffentlichen|posten|teilen|bestätigen|genehmigen|überweisen|abmelden
  enviar|eliminar|borrar|descartar|comprar|pagar|pedir|realizar pedido|reservar|suscribirse|donar|publicar|compartir|confirmar|aprobar|autorizar|transferir|cerrar sesión
  envoyer|supprimer|effacer|acheter|payer|commander|passer la commande|réserver|s'abonner|faire un don|publier|partager|confirmer|approuver|autoriser|virer|se déconnecter
  invia|elimina|cancella|scarta|acquista|paga|ordina|effettua ordine|prenota|abbonati|dona|pubblica|condividi|conferma|approva|autorizza|esci
  excluir|apagar|remover|fazer pedido|finalizar compra|assinar|doar|compartilhar|partilhar|aprovar|sair
  verzenden|versturen|verwijderen|wissen|kopen|betalen|bestelling plaatsen|boeken|abonneren|doneren|publiceren|plaatsen|delen|bevestigen|goedkeuren|afmelden|uitloggen
  wyślij|usuń|skasuj|odrzuć|kup|kup teraz|zapłać|kupuję i płacę|zamów|zamawiam|zarezerwuj|subskrybuj|wesprzyj|opublikuj|udostępnij|potwierdź|zatwierdź|autoryzuj|wyloguj|wyloguj się
  gönder|sil|kaldır|satın al|öde|sipariş ver|rezervasyon yap|abone ol|bağış yap|yayınla|paylaş|onayla|çıkış yap|oturumu kapat
  kirim|hapus|buang|beli|bayar|pesan|pesan sekarang|langganan|donasi|terbitkan|bagikan|konfirmasi|setujui|keluar
  отправить|удалить|стереть|купить|оплатить|заказать|оформить заказ|забронировать|подписаться|пожертвовать|опубликовать|поделиться|подтвердить|одобрить|перевести|выйти
  إرسال|حذف|إزالة|شراء|دفع|ادفع|اطلب الآن|تأكيد الطلب|احجز|اشتراك|تبرع|نشر|مشاركة|تأكيد|موافقة|تسجيل الخروج
  שלח|שליחה|מחק|מחיקה|הסר|קנה|שלם|תשלום|הזמן|בצע הזמנה|הירשם כמנוי|תרום|פרסם|שתף|אשר|אישור|התנתק
  送信|送信する|削除|削除する|破棄|購入|購入する|支払う|注文|注文する|注文を確定する|予約する|登録する|寄付する|公開|公開する|投稿|投稿する|共有|確認する|承認|承認する|ログアウト
  보내기|전송|삭제|삭제하기|제거|구매|구매하기|결제|결제하기|주문|주문하기|예약하기|구독|구독하기|기부하기|게시|게시하기|공유|승인|로그아웃
  发送|删除|移除|丢弃|购买|立即购买|付款|支付|下单|提交订单|提交|预订|订阅|捐赠|发布|分享|确认|批准|授权|转账|退出登录
  傳送|發送|送出|刪除|捨棄|購買|立即購買|提交訂單|預訂|訂閱|捐款|發佈|發布|確認|核准|授權|轉帳|登出
  ส่ง|ลบ|นำออก|ซื้อ|ชำระเงิน|จ่ายเงิน|สั่งซื้อ|จอง|สมัครสมาชิก|บริจาค|เผยแพร่|โพสต์|แชร์|ยืนยัน|อนุมัติ|ออกจากระบบ
`;

const listed = (list: string) => list.split(/[|\n]/u).flatMap((label) => label.trim() || []);
const finalLabels = new Set(listed(FINAL_LABELS));
const finalButtons = new Set(["allow", "replace"]);

const finalPhrase =
  /^(?:discard|erase|approve)\b|\bplace (?:your |my |the )?order\b|\bconfirm (?:(?:your|my|the|and) )?(?:order|payment|pay|purchase|booking|reservation|deletion)\b|\bcomplete (?:your |my |the )?(?:order|purchase|booking|reservation)\b|\b(?:don't|do not) save\b|\bforce quit\b|\brevert (?:to|all)\b|\breset (?:all|everything|settings|password)\b|\bremove (?:this |the )?(?:member|user|account|access|device)\b|\bempty (?:the )?(?:trash|bin|recycle bin)\b|\bmerge (?:pull request|into)\b|\b(?:always allow|allow (?:once|always|this time))\b|^last (?:saved|opened)$/u;
const englishFinalVerb = /\b(?:subscribe|donate|withdraw|erase|discard|merge|approve|authori[sz]e)\b/iu;

const AMBIGUOUS_WORDS = new Set(["pesan", "ordina", "перевести", "sair", "esci", "keluar", "выйти"]);
const unspaced = /^[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}ー]+$/u;
const hanOnly = /^\p{sc=Han}+$/u;
const thai = /^\p{sc=Thai}+$/u;
const foreignLabels = listed(FINAL_LABELS.trim().split("\n").slice(1).join("\n")).filter(
  (label) => !AMBIGUOUS_WORDS.has(label),
);
const unspacedLabels = foreignLabels.filter((label) => unspaced.test(label) && label.length >= 2);
const spacedLabels = foreignLabels.filter((label) => !unspaced.test(label));

const wholeWord = (words: readonly string[]) =>
  new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])(?:${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")).join("|")})(?![\\p{L}\\p{M}\\p{N}])`,
    "iu",
  );
const foreignLabel = wholeWord(spacedLabels);

const REQUEST_WORDS = `
  schick|schicke|sende|lösche|kauf|kaufe|bezahle|bestelle|buche|überweise|entferne|antworte
  envía|envia|manda|borra|elimina|compra|paga|reserva|publica|comparte|responde
  envoie|envoyez|supprime|achète|paie|paye|réserve|publie|partage|réponds|efface
  cancella|prenota|rispondi|acquista|condividi
  envie|mande|apague|exclua|compre|pague|responda
  stuur|verstuur|verwijder|koop|betaal|bestel|beantwoord
  wyślij|usuń|skasuj|kup|zapłać|zamów|odpisz|odpowiedz|opublikuj|zarezerwuj|napisz do
  gönder|sil|yanıtla|kirim|hapus|beli|bayar|balas
  отправь|удали|купи|оплати|закажи|ответь|опубликуй|забронируй|сотри|перешли
  أرسل|احذف|اشتر|ادفع|שלח|מחק|קנה|שלם|ענה|הזמן
`;
const foreignRequest = wholeWord([...listed(REQUEST_WORDS), ...spacedLabels]);
const unspacedRequest =
  /送って|送信|消して|削除|買って|購入|払って|注文|予約して|投稿して|返信|보내|전송|삭제|사줘|구매|결제|주문|답장|지워|发给|发送|发消息|回复|删|买|付款|支付|下单|傳給|傳送|回覆|刪|買|ส่ง|ลบ|ซื้อ|จ่าย|ตอบ/u;
const requestVerb =
  /(?:^|\b(?:and|then|to|please|now|you|just)\s+|[,.;:!?]\s*)(?:tell|message|e-?mail|dm|reply|respond|notify|ping|forward|subscribe|donate|withdraw|merge|approve|authori[sz]e|confirm|remove|erase|discard|text\s+(?!box|field|mode|tool|size|color|style)\p{L}+|order\s+(?:a|an|me|us|some|the|it|this|that|one|two)|book\s+(?:a|an|me|the|it|us))\b(?!\s+me\b)/iu;
const frenchWish = /\benvie d(?:e\b|['’])/giu;
const removalWords =
  /\b(?:delet(?:es?|ing)|remove|erase|discard|merge|trash)\b|(?<![\p{L}\p{M}])(?:löschen?|entfernen?|eliminar?|borrar?|supprimer?|supprime|effacer?|cancella|apagu?e|apagar|exclua|excluir|remover|verwijder(?:en)?|wissen|usuń|skasuj|sil|kaldır|hapus|buang|удали(?:ть)?|сотри|стереть|احذف|حذف|מחק|הסר)(?![\p{L}\p{M}])|消して|削除|삭제|지워|제거|删除?|刪除?|移除|ลบ/giu;

export function hasConsequence(text: string): boolean {
  return consequential.test(text.replace(consequentialNoun, " "));
}

function namesConsequence(text: string): boolean {
  return consequential.test(text);
}

export function consequentialWord(word: string): boolean {
  return consequential.exec(word)?.[0].length === word.length;
}

export function consequentialRequest(text: string, undoableContent: boolean): boolean {
  const wanted = text.replace(frenchWish, " ");
  const request = undoableContent ? wanted.replace(removalWords, " ") : wanted;
  return (
    hasConsequence(request) ||
    requestVerb.test(request) ||
    foreignRequest.test(request) ||
    unspacedRequest.test(request)
  );
}

function plainLabel(name: string): string {
  return name
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[\p{P}\p{S}\s]+$|^[\p{P}\p{S}\s]+/gu, "")
    .replace(/\s+/gu, " ");
}

function finalLabel(name: string): boolean {
  const label = plainLabel(name);
  if (finalLabels.has(label) || finalPhrase.test(label)) return true;
  if (!unspaced.test(label))
    return label.split(" ").length <= 4 && (foreignLabel.test(label) || englishFinalVerb.test(label));
  return unspacedLabels.some((final) =>
    hanOnly.test(label) || thai.test(label) ? label.startsWith(final) : label.endsWith(final),
  );
}

export function consequentialButton(name: string): boolean {
  const label = name.trim();
  return (
    finalLabel(label) ||
    finalButtons.has(plainLabel(label)) ||
    consequential.exec(label)?.index === 0 ||
    (label.split(/\s+/u).length <= 4 && hasConsequence(label))
  );
}

export function consequentialMenu(path: readonly string[]): boolean {
  const item = path.at(-1) ?? "";
  return namesConsequence(item) || finalLabel(item);
}
