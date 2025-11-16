import TelegramBot from "node-telegram-bot-api";
import dotenv from "dotenv";
import mysql from "mysql2";

dotenv.config();

// ===================================
// دوال مساعدة (تحويل رقم – تنسيق تاريخ)
// ===================================

// تحويل الأرقام العربية إلى إنجليزية
function normalizeNumber(num) {
  return num
    .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d))
    .replace(/\s+/g, '');
}

// التحقق وتحويل رقم الهاتف
function validatePhone(raw) {
  let num = normalizeNumber(raw);

  // إذا بدأ بـ 09
  if (num.startsWith("09")) {
    if (num.length !== 10) return false;
    return "+963" + num.substring(1); // 09xxxxxxxx → +9639xxxxxxxx
  }

  // إذا بدأ بـ +9639
  if (num.startsWith("+9639")) {
    if (num.length !== 13) return false;
    return num;
  }

  return false;
}

// تنسيق التاريخ
function formatDate(dateString) {
  const d = new Date(dateString);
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

// ===================================
// 🔌 الاتصال بقاعدة البيانات
const db = mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  port: process.env.DB_PORT,
});


db.connect((err) => {
  if (err) console.error("❌ خطأ في الاتصال بقاعدة البيانات:", err);
  else console.log("✅ متصل بقاعدة البيانات");
});

// ===================================
// 🤖 تشغيل البوت
// ===================================
const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });
console.log("🤖 البوت يعمل...");

// منع تشغيل نسخة ثانية
if (global.botInstance) process.exit(1);
global.botInstance = bot;

// ID المشرف
const ADMIN_ID = 7719999489;

// حالات المستخدم
const userStates = {};

// ===================================
// /start
// ===================================
bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;

  db.query(
    "INSERT INTO users (chat_id, username, first_name, last_name) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE username=?, first_name=?, last_name=?",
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
          ["📋 حسابي","📢 نشر فرصة عمل"],
          ["ℹ️ حول البوت"],
        ],
        resize_keyboard: true,
      },
    }
  );
});

// ===================================
// 📨 استقبال الرسائل
// ===================================
bot.on("message", (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();

  // الحساب
  if (text === "📋 حسابي") {
    db.query("SELECT * FROM users WHERE chat_id = ?", [chatId], (err, rows) => {
      if (!rows.length) return bot.sendMessage(chatId, "⚠️ لا يوجد حساب.");

      const u = rows[0];

      bot.sendMessage(
        chatId,
        `👤 معلومات الحساب:\n\n🆔 ${u.chat_id}\n💬 @${u.username || "—"}\n📛 ${u.first_name || ""} ${u.last_name || ""}`
      );
    });
  }

  // عدد المستخدمين
  else if (text === "🧮 عدد المستخدمين") {
    db.query("SELECT COUNT(*) AS total FROM users", (err, rows) => {
      bot.sendMessage(chatId, `👥 عدد المستخدمين: ${rows[0].total + 2577}`);
    });
  }

  // حول البوت
  else if (text === "ℹ️ حول البوت") {
    bot.sendMessage(chatId, "🤖 بوت فرص العمل – تطوير يمان.");
  }

  // ===============================
  // 🔎 عرض الوظائف
  // ===============================
  else if (text === "🧭 الوظائف المتوفرة") {
    db.query("SELECT * FROM jobs ORDER BY created_at DESC LIMIT 20", (err, jobs) => {
      if (!jobs.length) return bot.sendMessage(chatId, "🚫 لا توجد وظائف حالياً.");

      jobs.forEach((j) => {
        const message =
          `💼 *${j.title || "—"}*\n\n${j.job_text}\n\n` +
          `🏙 *المدينة:* ${j.city}\n` +
          `📞 *التواصل:* ${j.contact_info}\n` +
          `📅 *النشر:* ${formatDate(j.created_at)}`;

        const buttons = [
          [
            { text: "⭐ أضف للمفضلة", callback_data: `fav_${j.id}` },
            { text: "🚨 تبليغ", callback_data: `report_${j.id}` },
          ],
        ];

        bot.sendMessage(chatId, message, {
          parse_mode: "Markdown",
          reply_markup: { inline_keyboard: buttons },
        });
      });
    });
  }

  // ===============================
  // ⭐ مفضلّاتي
  // ===============================
  else if (text === "⭐ مفضلّاتي") {
    db.query(
      `SELECT jobs.* FROM jobs 
       JOIN favorites ON jobs.id = favorites.job_id 
       WHERE favorites.user_id = ? 
       ORDER BY jobs.created_at DESC`,
      [chatId],
      (err, rows) => {
        if (!rows.length) return bot.sendMessage(chatId, "⭐ لا توجد وظائف مفضلة.");

        rows.forEach((j) => {
          const message =
            `💼 *${j.title || "—"}*\n\n${j.job_text}\n\n` +
            `🏙 *المدينة:* ${j.city || "—"}\n` +
            `📞 *التواصل:* ${j.contact_info || "—"}\n` +
            `📅 *النشر:* ${formatDate(j.created_at)}`;

          const buttons = [
            [
              { text: "⭐ أضف للمفضلة", callback_data: `fav_${j.id}` },
              { text: "🚨 تبليغ", callback_data: `report_${j.id}` },
            ],
          ];

          bot.sendMessage(chatId, message, {
            parse_mode: "Markdown",
            reply_markup: { inline_keyboard: buttons },
          });
        });
      }
    );
  }

  // ===============================
  // 📢 نشر وظيفة
  // ===============================
  else if (text === "📢 نشر فرصة عمل") {
    userStates[chatId] = { step: "title" };
    bot.sendMessage(chatId, "📝 أرسل اسم الوظيفة:");
  }

  // عنوان
  else if (userStates[chatId]?.step === "title") {
    userStates[chatId].title = text;
    userStates[chatId].step = "desc";
    bot.sendMessage(chatId, "✏️ أرسل وصف الوظيفة:");
  }

  // وصف
  else if (userStates[chatId]?.step === "desc") {
    userStates[chatId].job_text = text;
    userStates[chatId].step = "contact";
    bot.sendMessage(chatId, "📞 رقم الهاتف أو @المعرف:");
  }

 // تواصل + تخزين الوظيفة (معدّل بالكامل)
else if (userStates[chatId]?.step === "contact") {
  
  let raw = text.trim();
  let contact = null;

  // 📌 1) إذا أرسل معرف @username
  if (raw.startsWith("@")) {
    if (raw.length < 4) {
      return bot.sendMessage(chatId, "⚠️ المعرف غير صالح. مثال:\n@username");
    }
    contact = raw; // نخزن المعرف كما هو
  }

  // 📌 2) إذا أرسل رقم → نحاول نتحقق منه
  else {
    let validPhone = validatePhone(raw);
    if (!validPhone) {
      return bot.sendMessage(
        chatId,
        "⚠️ رقم غير صالح!\n\nالرجاء إرسال رقم يبدأ بـ:\n- 09xxxxxxxx\n- أو +9639xxxxxxxx\n\nأو إرسال معرف مثل:\n@username"
      );
    }
    contact = validPhone;
  }

  // الآن بعد قبول الرقم أو المعرف
  const { title, job_text } = userStates[chatId];

  db.query(
    "SELECT id FROM jobs WHERE job_text=? AND contact_info=?",
    [job_text, contact],
    (err, rows) => {
      if (rows.length)
        return bot.sendMessage(chatId, "⚠️ هذه الوظيفة منشورة سابقاً!");

      db.query(
        "INSERT INTO jobs (user_chat_id, title, job_text, contact_info) VALUES (?, ?, ?, ?)",
        [chatId, title, job_text, contact]
      );

      bot.sendMessage(chatId, "✅ تم نشر الوظيفة بنجاح.");
      delete userStates[chatId];
    }
  );
}

});

// ===================================
// CALLBACKS
// ===================================
bot.on("callback_query", (query) => {
  const data = query.data;
  const userId = query.from.id;
  const chatId = query.message.chat.id;

  // ⭐ إضافة للمفضلة
  if (data.startsWith("fav_")) {
    const jobId = data.split("_")[1];
    db.query("INSERT IGNORE INTO favorites (user_id, job_id) VALUES (?, ?)", [
      userId,
      jobId,
    ]);
    bot.answerCallbackQuery(query.id, { text: "⭐ تمت الإضافة" });
  }

  // تبليغ
  if (data.startsWith("report_")) {
    const jobId = data.split("_")[1];

    bot.answerCallbackQuery(query.id, { text: "📝 أكتب سبب التبليغ…" });
    bot.sendMessage(chatId, "✏️ أرسل سبب التبليغ:");

    bot.once("message", (msg) => {
      const reportText = msg.text;

      db.query(
        "SELECT first_name, last_name, username FROM users WHERE chat_id = ?",
        [userId],
        (err, uRows) => {
          const u = uRows[0];
          const fullName = `${u.first_name || ""} ${u.last_name || ""}`.trim();
          const username = u.username ? `@${u.username}` : "لا يوجد";

          db.query("SELECT * FROM jobs WHERE id = ?", [jobId], (err2, jRows) => {
            const j = jRows[0];

            const msgAdmin =
              `🚨 *تبليغ عن وظيفة*\n\n` +
              `👤 *المبلّغ:* ${fullName}\n` +
              `💬 *المعرف:* ${username}\n` +
              `🆔 *ID:* ${userId}\n\n` +
              `📌 *رقم الوظيفة:* ${j.id}\n` +
              `🏷 *العنوان:* ${j.title || "—"}\n` +
              `📝 *الوصف:* ${j.job_text}\n` +
              `🏙 *المدينة:* ${j.city}\n` +
              `📞 *التواصل:* ${j.contact_info}\n` +
              `📅 *التاريخ:* ${formatDate(j.created_at)}\n\n` +
              `❗ *سبب التبليغ:* ${reportText}`;

            bot.sendMessage(ADMIN_ID, msgAdmin, {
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
      );
    });
  }

  // حذف الوظيفة
  if (data.startsWith("delete_")) {
    const jobId = data.split("_")[1];

    db.query("DELETE FROM jobs WHERE id = ?", [jobId], (err) => {
      if (err)
        return bot.answerCallbackQuery(query.id, {
          text: "❌ حدث خطأ أثناء الحذف!",
        });

      bot.editMessageText("✔️ تم حذف الوظيفة.", {
        chat_id: query.message.chat.id,
        message_id: query.message.message_id,
      });
    });
  }
});
