/**
 * クレカきろく帳 ― 写真の文字認識（Google ドライブの OCR）連携
 *
 * 使い方（くわしくはアプリの「設定手順」ページ）
 *  1. このコードを Google Apps Script に貼り付けて保存
 *  2. 左の「サービス」から「Drive API」を追加
 *  3. 関数「setup」を実行して許可 → 実行ログに出る「合言葉」をメモ
 *  4. 「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」
 *     次のユーザーとして実行：自分 / アクセスできるユーザー：全員
 *  5. 表示されたウェブアプリの URL と合言葉を、アプリの「⚙️ 設定」に入力
 *
 * 写真は文字にするあいだだけ、あなたの Google ドライブに一時的に置かれ、
 * 文字を取り出したらすぐに削除されます。合言葉が違う呼び出しには何もしません。
 */

const KEY_NAME = 'APP_KEY';

/** 最初に一度だけ実行：合言葉を作って表示し、必要な権限を確認します */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty(KEY_NAME);
  if (!key) {
    key = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    props.setProperty(KEY_NAME, key);
  }
  if (typeof Drive === 'undefined') {
    throw new Error('「Drive API」がまだ追加されていません。左の「サービス」から追加してください。');
  }
  DriveApp.getRootFolder(); // ドライブの権限確認（ファイルは作りません）
  Logger.log('準備OK。アプリに入力する合言葉：' + key);
}

/** 合言葉を作り直したいとき（古い合言葉は使えなくなります） */
function resetKey() {
  PropertiesService.getScriptProperties().deleteProperty(KEY_NAME);
  setup();
}

/** ブラウザで URL を開いたときの表示（動作確認用） */
function doGet() {
  return json_({ ok: true, app: 'kurekaki', message: 'クレカきろく帳の連携は動いています' });
}

/** アプリからの呼び出し */
function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const key = PropertiesService.getScriptProperties().getProperty(KEY_NAME);
    if (!key || req.key !== key) return json_({ ok: false, error: 'bad_key' });

    if (req.action === 'ping') {
      return json_({ ok: true, drive: typeof Drive !== 'undefined' });
    }
    if (req.action === 'ocr') {
      if (!req.image) return json_({ ok: false, error: 'no_image' });
      return json_({ ok: true, text: ocr_(req.image, req.mime) });
    }
    return json_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

/** 画像を Google ドキュメントに変換（OCR）して文字を取り出し、すぐ削除する */
function ocr_(base64, mime) {
  if (typeof Drive === 'undefined') throw new Error('no_drive');
  const blob = Utilities.newBlob(Utilities.base64Decode(base64), mime || 'image/jpeg', 'kurekaki-ocr.jpg');
  const name = 'kurekaki-ocr-' + Date.now();
  let file;
  if (Drive.Files.create) {
    // Drive API v3
    file = Drive.Files.create({ name: name, mimeType: MimeType.GOOGLE_DOCS }, blob, { ocrLanguage: 'ja', fields: 'id' });
  } else {
    // Drive API v2
    file = Drive.Files.insert({ title: name, mimeType: MimeType.GOOGLE_DOCS }, blob, { ocr: true, ocrLanguage: 'ja' });
  }
  try {
    return DocumentApp.openById(file.id).getBody().getText();
  } finally {
    try {
      Drive.Files.remove(file.id);
    } catch (e) {
      DriveApp.getFileById(file.id).setTrashed(true);
    }
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
