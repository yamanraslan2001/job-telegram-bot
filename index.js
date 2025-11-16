import TelegramBot from "node-telegram-bot-api";
import mysql from "mysql2";
import dotenv from "dotenv";

dotenv.config();

// =============================
// دوال مساعدة
// =============================

// تحويل الأرقام العربية إلى إنجليزية
function normalizeNumber(num) {
  return num
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/\s+/g, "");
}

// التحقق من رقم الهاتف السوري
function validatePhone(raw) {
  let num = normalizeNumber(raw);

  if (num.startsWith("09") && num.length === 10) {
    return "+963" + num.substring(1);
  }

  if (num.startsWith("+9639") && num.length === 13) {
    return num;
  }

  return false;
}

// تنسيق التاريخ
function formatDate(time) {
  const d = new Date(time);
  let day = d.getDate();
  let month = d.getMonth() + 1;
  let year = d.getFullYear();

  let hours = d.getHours();
  let minutes = d.getMinutes();

  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  if (minutes < 10) minutes = "0" + minutes;

  return `${day}/${month}/${year} ${hours}:${minutes} ${ampm}`;
}

// =============================
// اتصال MySQL (POOL)
// =============================
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT || 3306,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
});

pool.getConnection((err, conn) => {
  if (err) {
    console.error("❌ خطأ الاتصال بقاعدة البيانات:", err);
  } else {
    console.log("✅ تم الاتصال بقاعدة البيانات");
    conn.release();
  }
});

// PROMISE QUERY
function query(sql, params = []) {
  return new Promise((resolve, reject) => {
    pool.query(sql, params, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });
}

// =============================
// تشغيل البوت
// =============================
if (global.botInstance) {
  console.log("⚠️ محاولة تشغيل نسخة ثانية من البوت → إيقاف");
  process.exit(1);
}

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });
global.botInstance = bot;

console.log("🤖 البوت يعمل الآن...");

const ADMIN_ID = 7719999489;
const userStates = {};

// =============================
// /start — تسجيل المستخدم
// =============================
bot.onText(/\/start/, async (msg) => {
  const chatId = msg.chat.id;

  try {
    await query(
      `INSERT INTO users (chat_id, username, first_name, last_name)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
       username=?, first_name=?, last_name=?`,
      [
        chatId,
        msg.from.username || "",
        msg.from.first_name || "",
        msg.from.last_name || "",
        msg.from.username || "",
        msg.from.first_name || "",
        msg.from.last_name || "",
      ]
    );

    bot.sendMessage(
      chatId,
      `أهلاً ${msg.from.first_name}! 👋`,
      {
        reply_markup: {
          keyboard: [
            ["🧭 الوظائف المتوفرة", "⭐ مفضلّاتي"],
            ["📋 حسابي", "📢 نشر فرصة عمل"],
            ["ℹ️ حول البوت"]
          ],
          resize_keyboard: true,
        },
      }
    );
  } catch (err) {
    console.error("DB ERROR:", err);
    bot.sendMessage(chatId, "⚠️ حدث خطأ، حاول لاحقًا.");
  }
});

// =============================
// استقبال الرسائل
// =============================
bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();

  if (!text) return;

  // حسابي
  if (text === "📋 حسابي") {
    const rows = await query("SELECT * FROM users WHERE chat_id = ?", [chatId]);
    if (!rows.length) return bot.sendMessage(chatId, "⚠️ لا يوجد حساب.");

    const u = rows[0];

    return bot.sendMessage(
      chatId,
      `👤 معلومات الحساب:\n\n🆔 ${u.chat_id}\n💬 @${u.username || "—"}\n📛 ${u.first_name || ""} ${u.last_name || ""}`
    );
  }

  // حول البوت
  if (text === "ℹ️ حول البوت") {
    return bot.sendMessage(chatId, "🤖 بوت فرص العمل – تطوير يمان.");
  }

  // عرض الوظائف
  if (text === "🧭 الوظائف المتوفرة") {
    const jobs = await query(
      "SELECT * FROM jobs ORDER BY created_at DESC LIMIT 20"
    );

    if (!jobs.length) return bot.sendMessage(chatId, "🚫 لا توجد وظائف حالياً.");

    jobs.forEach((j) => {
      const message =
        `💼 *${j.title}*\n\n${j.job_text}\n\n` +
        `🏙 *المدينة:* ${j.city}\n` +
        `📞 *التواصل:* ${j.contact_info}\n` +
        `📅 *النشر:* ${formatDate(j.created_at)}`;

      const buttons = [[
        { text: "⭐ أضف للمفضلة", callback_data: `fav_${j.id}` },
        { text: "🚨 تبليغ", callback_data: `report_${j.id}` }
      ]];

      bot.sendMessage(chatId, message, {
        parse_mode: "Markdown",
        reply_markup: { inline_keyboard: buttons },
      });
    });
  }

  // المفضلة
  if (text === "⭐ مفضلّاتي") {
    const rows = await query(
      `SELECT jobs.* FROM jobs
       JOIN favorites ON jobs.id = favorites.job_id
       WHERE favorites.user_id = ?
       ORDER BY jobs.created_at DESC`,
      [chatId]
    );

    if (!rows.length) return bot.sendMessage(chatId, "⭐ لا توجد وظائف مفضلة.");

    rows.forEach((j) => {
      const message =
        `💼 *${j.title}*\n\n${j.job_text}\n\n` +
        `🏙 *المدينة:* ${j.city}\n` +
        `📞 *التواصل:* ${j.contact_info}\n` +
        `📅 *النشر:* ${formatDate(j.created_at)}`;

      bot.sendMessage(chatId, message, {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [[
            { text: "⭐ أضف للمفضلة", callback_data: `fav_${j.id}` },
            { text: "🚨 تبليغ", callback_data: `report_${j.id}` }
          ]],
        },
      });
    });
  }

  // نشر وظيفة
  if (text === "📢 نشر فرصة عمل") {
    userStates[chatId] = { step: "title" };
    return bot.sendMessage(chatId, "📝 أرسل اسم الوظيفة:");
  }

  // عنوان الوظيفة
  if (userStates[chatId]?.step === "title") {
    userStates[chatId].title = text;
    userStates[chatId].step = "desc";
    return bot.sendMessage(chatId, "✏️ أرسل وصف الوظيفة:");
  }

  // وصف الوظيفة
  if (userStates[chatId]?.step === "desc") {
    userStates[chatId].job_text = text;
    userStates[chatId].step = "contact";
    return bot.sendMessage(chatId, "📞 رقم الهاتف أو @المعرف:");
  }

  // التواصل
  if (userStates[chatId]?.step === "contact") {
    let raw = text.trim();
    let contact = null;

    if (raw.startsWith("@")) {
      if (raw.length < 4) {
        return bot.sendMessage(chatId, "⚠️ المعرف غير صالح.");
      }
      contact = raw;
    } else {
      let valid = validatePhone(raw);
      if (!valid) {
        return bot.sendMessage(
          chatId,
          "⚠️ رقم غير صالح!\nالرجاء إرسال 09xxxxxxxx أو +9639xxxxxxxx أو معرف @username"
        );
      }
      contact = valid;
    }

    const { title, job_text } = userStates[chatId];

    const exists = await query(
      "SELECT id FROM jobs WHERE job_text=? AND contact_info=?",
      [job_text, contact]
    );

    if (exists.length)
      return bot.sendMessage(chatId, "⚠️ هذه الوظيفة منشورة سابقاً!");

    await query(
      "INSERT INTO jobs (user_chat_id, title, job_text, contact_info) VALUES (?, ?, ?, ?)",
      [chatId, title, job_text, contact]
    );

    bot.sendMessage(chatId, "✅ تم نشر الوظيفة بنجاح.");
    delete userStates[chatId];
  }
});

// =============================
// CALLBACKS
// =============================
bot.on("callback_query", async (queryObj) => {
  const data = queryObj.data;
  const userId = queryObj.from.id;
  const chatId = queryObj.message.chat.id;

  // إضافة للمفضلة
  if (data.startsWith("fav_")) {
    const jobId = data.split("_")[1];
    await query(
      "INSERT IGNORE INTO favorites (user_id, job_id) VALUES (?, ?)",
      [userId, jobId]
    );

    return bot.answerCallbackQuery(queryObj.id, {
      text: "⭐ تمت الإضافة للمفضلة",
    });
  }

  // تبليغ
  if (data.startsWith("report_")) {
    const jobId = data.split("_")[1];

    bot.answerCallbackQuery(queryObj.id, { text: "📝 أرسل سبب التبليغ…" });
    bot.sendMessage(chatId, "✏️ أرسل سبب التبليغ:");

    bot.once("message", async (msg) => {
      const reason = msg.text;

      const [u] = await query(
        "SELECT * FROM users WHERE chat_id = ?",
        [userId]
      );

      const [j] = await query("SELECT * FROM jobs WHERE id = ?", [jobId]);

      const reportMsg =
        `🚨 *تبليغ عن وظيفة*\n\n` +
        `👤 *المبلّغ:* ${u.first_name || ""} ${u.last_name || ""}\n` +
        `💬 *المعرف:* @${u.username || "—"}\n` +
        `🆔 *ID:* ${userId}\n\n` +
        `📌 *رقم الوظيفة:* ${j.id}\n` +
        `🏷 *العنوان:* ${j.title}\n` +
        `📝 *الوصف:* ${j.job_text}\n` +
        `🏙 *المدينة:* ${j.city}\n` +
        `📞 *التواصل:* ${j.contact_info}\n` +
        `📅 *التاريخ:* ${formatDate(j.created_at)}\n\n` +
        `❗ *سبب التبليغ:* ${reason}`;

      bot.sendMessage(ADMIN_ID, reportMsg, {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [
            [{ text: "🗑 حذف الوظيفة", callback_data: `delete_${j.id}` }],
          ],
        },
      });

      bot.sendMessage(chatId, "✅ تم إرسال التبليغ.");
    });
  }

  // حذف الوظيفة
  if (data.startsWith("delete_")) {
    const jobId = data.split("_")[1];

    await query("DELETE FROM jobs WHERE id = ?", [jobId]);

    bot.editMessageText("✔️ تم حذف الوظيفة.", {
      chat_id: chatId,
      message_id: queryObj.message.message_id,
    });
  }
});

// =============================
// إغلاق صحيح
// =============================
process.on("SIGINT", () => {
  console.log("🛑 إيقاف…");
  pool.end(() => process.exit(0));
});

process.on("SIGTERM", () => {
  console.log("🛑 إنهاء…");
  pool.end(() => process.exit(0));
});
