const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const OpenAI = require('openai');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

// ==========================================
// CONFIGURATION
// ==========================================
const clientAI = new OpenAI({
    baseURL: "http://localhost:20128/v1",
    apiKey: "sk-e18488f34d51cfc1-05603b-f18aa2ed"
});

const GOOGLE_SHEET_WEBHOOK_URL = "https://script.google.com/macros/s/AKfycbwpTREY3-a5JCrMrJ6F6aY37FMJu-zIAzHw3YjNM70OkAsMcLkgt2E1Z6Jt1P4NdreZdg/exec";
const ADMIN_ALERT_PHONE = '918088153389@c.us';
const OFFLINE_QUEUE_FILE = path.join(__dirname, 'failed_orders.json');

const browserPath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const client = new Client({
    authStrategy: new LocalAuth({ dataPath: './kitchen_session' }),
    puppeteer: {
        headless: false,
        executablePath: browserPath,
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--no-first-run'
        ]
    }
});

const conversationHistory = new Map();
const botSentMessageIds = new Set();

function normalizeChatId(rawId) {
    if (!rawId) return "default_session";
    return rawId.replace('@c.us', '').replace('@lid', '').replace('@s.whatsapp.net', '');
}

function getHistory(rawId) {
    const key = normalizeChatId(rawId);
    if (!conversationHistory.has(key)) {
        conversationHistory.set(key, []);
    }
    return conversationHistory.get(key);
}

// Phone Number Formatter: Always guarantees leading '+'
async function getActualPhoneNumber(msg, targetChatId) {
    try {
        const myWidUser = client.info?.wid?.user;
        if (msg.fromMe || (myWidUser && targetChatId.includes(myWidUser))) {
            return myWidUser ? `+${myWidUser}` : "+918088153389";
        }

        const contact = await msg.getContact();
        if (contact && contact.number) {
            return contact.number.startsWith('+') ? contact.number : `+${contact.number}`;
        }
    } catch (e) {
        // Fallback
    }

    const digits = targetChatId.replace('@lid', '').replace('@c.us', '').replace(/[^0-9]/g, '');
    return digits ? `+${digits}` : "+918088153389";
}

// System Instruction
const SYSTEM_INSTRUCTION = `
You are the official WhatsApp assistant for "Sahana's Kitchen" located in Jnana Jyothi Nagar, Bengaluru.
Chef Sahana prepares authentic Naati-style non-veg & veg specialties (portions in 1 KG and 500g).

Location & Delivery:
- Base: Jnana Jyothi Nagar, Bengaluru.
- Delivery Radius: Up to 17 km across Bengaluru (Nagarbavi, Vijayanagar, Jayanagar, JP Nagar, Rajajinagar, Banashankari, RR Nagar, Kengeri, etc. are within range).
- Web catalog link: https://chat.hungrybotz.com/?restaurantId=rst_8605389546c14e95_mr8tni1y

STRICT MENU FORMATTING RULE:
- NEVER use markdown heading symbols like "##" or "###". WhatsApp does not render them.
- Format menu items cleanly using food emojis and bold labels:

🥩 *Mutton Specialties*
• 🍲 *Mutton Biryani:* 1 KG = ₹2,000 | 500g = ₹1,000
• 🥣 *Mutton Kheema Saaru:* 1 KG = ₹2,200 | 500g = ₹1,100
• 🍖 *Mutton Chops:* 1 KG = ₹2,000 | 500g = ₹1,000
• 🌶️ *Mutton Pepper Fry:* 1 KG = ₹2,000 | 500g = ₹1,000
• 🍲 *Mutton Saaru:* 1 KG = ₹2,000 | 500g = ₹1,000

🍗 *Chicken Specialties*
• 🍛 *Chicken Biryani:* 1 KG = ₹800 | 500g = ₹400
• 🧈 *Chicken Ghee Roast:* 1 KG = ₹1,000 | 500g = ₹500
• 🌶️ *Chicken Pepper Fry:* 1 KG = ₹800 | 500g = ₹400
• 🍖 *Chicken Chops:* 1 KG = ₹800 | 500g = ₹400
• 🥣 *Chicken Saaru:* 1 KG = ₹800 | 500g = ₹400
• 🍢 *Chicken Kebab (with bone):* 1 KG = ₹800 | 500g = ₹400
• 🍢 *Chicken Kebab (boneless):* 1 KG = ₹1,100 | 500g = ₹550

🌾 *Breads & Accompaniments*
• 🍚 *Ghee Rice:* 1 KG = ₹500 | 500g = ₹250
• 🟤 *Ragi Mudde:* ₹28 / pc
• 🫓 *Chapati:* ₹40 (2 pcs)
• 🥚 *Boiled Eggs:* ₹40 (2 pcs)

🍨 *Desserts*
• 🍯 *Gulab Jamun:* ₹32 (2 pcs) | ₹800 (50 pcs)
• 🥛 *Payasa:* ₹99 (250ml) | ₹792 (2 Liters)

Payment Details:
- 📌 *UPI ID:* sahanaskitchen@okaxis
- 💵 *Cash on Delivery (COD):* Available

CRITICAL CONVERSATIONAL RULES:
1. ALWAYS ASK FOR CUSTOMER NAME: As soon as the customer mentions dishes to order, calculate their bill and prompt them for their delivery details using this exact template:
"To proceed with your order, please provide:
📝 *Your Name:*
📍 *Delivery Address:*
⏰ *Preferred Delivery Time:*"

2. Always calculate itemized price breakdown and print the exact *Total Bill: ₹...* in bold.
3. DATA EXPORT REQUIREMENT: Whenever an order is confirmed, or when name/address/time is updated, append the following tag on a new line at the very end:
<!--ORDER_DATA:{"name":"Extracted Customer Name","items":"Clean Food Items List","address":"Delivery Address with Slot","amount":"₹XXXX","status":"Cash on Delivery or Paid via UPI or Confirmed"}-->
`;

// Offline Queue & Sheet Logger
function saveToOfflineQueue(orderPayload) {
    try {
        let queue = [];
        if (fs.existsSync(OFFLINE_QUEUE_FILE)) {
            const raw = fs.readFileSync(OFFLINE_QUEUE_FILE, 'utf8');
            queue = raw ? JSON.parse(raw) : [];
        }
        queue.push(orderPayload);
        fs.writeFileSync(OFFLINE_QUEUE_FILE, JSON.stringify(queue, null, 2));
        console.log(`💾 Order securely saved to local offline backup queue (${queue.length} pending).`);
    } catch (e) {
        console.error("❌ Failed to write to local offline queue file:", e.message);
    }
}

async function logOrderToSheet(customerPhone, customerName, items, address, totalAmount, paymentStatus) {
    const payload = {
        timestamp: new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
        phone: customerPhone,
        name: customerName || "Customer",
        order: items,
        address: address,
        amount: totalAmount,
        status: paymentStatus
    };

    try {
        console.log(`📡 Sending order row to Google Sheets for ${customerName} (${customerPhone})...`);
        const res = await axios.post(GOOGLE_SHEET_WEBHOOK_URL, payload, { timeout: 10000 });
        console.log(`📊 Google Sheets successfully updated! Result:`, res.data);
    } catch (err) {
        console.error(`⚠️ Sheet sync failed (${err.message})! Engaging offline safe-guard...`);
        saveToOfflineQueue(payload);
    }
}

// Background Worker: Retries failed orders every 2 minutes
setInterval(async () => {
    if (!fs.existsSync(OFFLINE_QUEUE_FILE)) return;
    try {
        const raw = fs.readFileSync(OFFLINE_QUEUE_FILE, 'utf8');
        let queue = raw ? JSON.parse(raw) : [];
        if (!queue || queue.length === 0) return;

        console.log(`🔄 [Safe-guard] Syncing ${queue.length} offline queued orders...`);
        const remainingQueue = [];

        for (const order of queue) {
            try {
                await axios.post(GOOGLE_SHEET_WEBHOOK_URL, order, { timeout: 8000 });
                console.log(`✅ [Safe-guard] Queued order for ${order.phone} synced to Google Sheets!`);
            } catch (err) {
                remainingQueue.push(order);
            }
        }
        fs.writeFileSync(OFFLINE_QUEUE_FILE, JSON.stringify(remainingQueue, null, 2));
    } catch (e) {
        console.error("Queue retry worker error:", e.message);
    }
}, 120000);

// Automated Crash Notifications
let isNotifyingCrash = false;
async function notifyAdminCrash(errorType, errorDetails) {
    if (isNotifyingCrash) return;
    isNotifyingCrash = true;

    try {
        const alertMsg = `⚠️ *Sahana's Kitchen Bot Crash Alert!*\n\n*Type:* ${errorType}\n*Details:* ${errorDetails}\n*Time:* ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}\n\n_Auto-recovery is active._`;
        if (client && client.info) {
            await client.sendMessage(ADMIN_ALERT_PHONE, alertMsg);
        }
    } catch (e) {
        console.error("Crash alert send error:", e.message);
    } finally {
        setTimeout(() => { isNotifyingCrash = false; }, 30000);
    }
}

process.on('uncaughtException', async (err) => {
    console.error('🔥 Critical Uncaught Exception:', err);
    await notifyAdminCrash('Uncaught Exception', err.message || err.toString());
});

process.on('unhandledRejection', async (reason) => {
    console.error('🔥 Critical Unhandled Rejection:', reason);
    await notifyAdminCrash('Unhandled Rejection', reason ? (reason.message || reason.toString()) : 'Unknown reason');
});

// AI Conversation
async function askAI(chatId, userQuery) {
    const history = getHistory(chatId);
    history.push({ role: "user", content: userQuery });

    if (history.length > 20) {
        history.splice(0, history.length - 20);
    }

    console.log(`⏳ Processing customer query: "${userQuery}"...`);

    try {
        const response = await clientAI.chat.completions.create({
            model: "kr/claude-sonnet-4.5",
            messages: [
                { role: "system", content: SYSTEM_INSTRUCTION },
                ...history
            ],
            temperature: 0.2
        }, { timeout: 25000 });

        const rawReply = response.choices[0].message.content;
        console.log(`✅ AI Response Generated!`);
        history.push({ role: "assistant", content: rawReply });
        return rawReply;
    } catch (err) {
        console.error("⚠️ AI Router Notice:", err.message);
        const fallback = `Got it! Chef Sahana's team has noted: "${userQuery}". Let us know your delivery address and preferred time slot!`;
        history.push({ role: "assistant", content: fallback });
        return fallback;
    }
}

// Unified Message Handler
let isProcessing = false;
async function processMessage(msg, targetChatId) {
    if (isProcessing) return;
    if (msg.id && botSentMessageIds.has(msg.id._serialized)) return;

    const userText = msg.body ? msg.body.trim() : '';
    if (!userText) return;

    isProcessing = true;
    console.log(`📩 Incoming: "${userText}"`);

    try {
        const rawReply = await askAI(targetChatId, userText);

        let displayReply = rawReply;
        const tagMatch = rawReply.match(/<!--ORDER_DATA:(\{.*?\})-->/s);

        if (tagMatch) {
            displayReply = rawReply.replace(/<!--ORDER_DATA:(\{.*?\})-->/s, '').trim();

            try {
                const orderData = JSON.parse(tagMatch[1]);
                
                // Fetch customer name
                const contact = await msg.getContact().catch(() => null);
                const pushName = contact?.pushname || msg._data?.notifyName || "";
                let finalCustomerName = "Akash R"; // Default for self-test
                
                if (orderData.name && orderData.name !== "Extracted Customer Name" && orderData.name !== "Customer Name") {
                    finalCustomerName = orderData.name;
                } else if (pushName) {
                    finalCustomerName = pushName;
                }

                // Fetch proper formatted phone number (+91...)
                const realPhoneNumber = await getActualPhoneNumber(msg, targetChatId);

                await logOrderToSheet(
                    realPhoneNumber,
                    finalCustomerName,
                    orderData.items,
                    orderData.address,
                    orderData.amount,
                    orderData.status
                );
            } catch (parseErr) {
                console.error("Tag parsing error:", parseErr.message);
            }
        }

        const sentMsg = await client.sendMessage(targetChatId, displayReply);
        if (sentMsg && sentMsg.id) {
            botSentMessageIds.add(sentMsg.id._serialized);
        }
        console.log(`🤖 Replied to WhatsApp!`);

    } catch (err) {
        console.error("Error processing message:", err.message);
    } finally {
        isProcessing = false;
    }
}

// Client Listeners
client.on('qr', (qr) => {
    console.log('\n📲 [SCAN QR CODE IN WHATSAPP]:\n');
    qrcode.generate(qr, { small: true });
});

client.on('authenticated', () => {
    console.log('🔑 WhatsApp Authenticated successfully!');
});

client.on('ready', () => {
    console.log('✅ Sahana\'s Kitchen AI Bot is live and listening!');
});

client.on('message', async (msg) => {
    if (msg.from.includes('@broadcast') || msg.isGroupMsg) return;
    await processMessage(msg, msg.from);
});

client.on('message_create', async (msg) => {
    if (!msg.body || (msg.id && botSentMessageIds.has(msg.id._serialized))) return;
    if (!msg.fromMe) return;

    const text = msg.body.trim();
    if (
        text.startsWith("Namaste!") || 
        text.startsWith("Got it! Chef Sahana") || 
        text.startsWith("✅") || 
        text.startsWith("💳") || 
        text.startsWith("📋") || 
        text.startsWith("🛒") || 
        text.startsWith("🥩") || 
        text.startsWith("🍗") || 
        text.startsWith("🌾") || 
        text.startsWith("🍨") || 
        text.startsWith("Perfect! Thank you") ||
        text.startsWith("To proceed with your order") ||
        text.startsWith("⚠️ *Sahana's Kitchen Bot Crash Alert!*")
    ) {
        return;
    }

    const myNumber = client.info?.wid?.user;
    const isSelf = (myNumber && msg.to.includes(myNumber)) || msg.to.endsWith('@lid') || msg.to === client.info?.wid?._serialized;

    if (isSelf) {
        await processMessage(msg, msg.to);
    }
});

console.log('🚀 Initializing WhatsApp Web browser...');
client.initialize();