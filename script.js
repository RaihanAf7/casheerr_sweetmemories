// ==========================================================================
// KONFIGURASI FIREBASE REALTIME DATABASE
// ==========================================================================
const firebaseConfig = {
    apiKey: "AIzaSyBS1lv6GildLilRzjXxaIyAZCO9XO2Dd-g",
    authDomain: "sweet-memories-kasir.firebaseapp.com",
    databaseURL: "https://sweet-memories-kasir-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "sweet-memories-kasir",
    storageBucket: "sweet-memories-kasir.firebasestorage.app",
    messagingSenderId: "50808003358",
    appId: "1:50808003358:web:9eaccbcb444bf3c638470f",
    measurementId: "G-7CSJPB1RCD"
};

let db = null;
let auth = null;
let isAdmin = false;

// Hanya email di daftar ini yang dianggap Admin (HARUS sama dengan email di Firebase Rules)
const ADMIN_EMAILS = ["admin@sm.com"];
const isAdminEmail = (email) => ADMIN_EMAILS.includes(String(email || "").trim().toLowerCase());

// ID acak per perangkat/browser. Dipakai sebagai "folder pribadi" pesanan tamu di Firebase
const DEVICE_ID_KEY = "sweet_memories_device_id";
const LEGACY_DEVICE_ID = "legacy-orders-before-privacy-update";
const getDeviceId = () => {
    let id = null;
    try { id = localStorage.getItem(DEVICE_ID_KEY); } catch (e) {}
    if (!id || id.length < 20) {
        const bytes = new Uint8Array(16);
        (window.crypto || window.msCrypto).getRandomValues(bytes);
        id = "dev-" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
        try { localStorage.setItem(DEVICE_ID_KEY, id); } catch (e) {}
    }
    return id;
};

try {
    if (typeof firebase !== "undefined") {
        firebase.initializeApp(firebaseConfig);
        db = firebase.database();
        if (firebase.auth) {
            auth = firebase.auth();
        }
    }
} catch (err) {
    console.warn("Firebase offline/skip:", err);
}

// State Management
let cart = [];
let transactions = [];
let pendingOrders = [];
let activeCategory = "all";
let searchQuery = "";
let currentOrderType = "Mahasiswa";
let currentReceiptData = null;
let selectedCustomProduct = null;
let btPrinterCharacteristic = null;

// State Nomor Antrean Berurut & Proteksi Klik Ganda
let cartQueueNo = null;          // nomor antrean yang "dibawa" dari pesanan pending yang dilanjutkan
let queueCounter = 0;            // nomor terakhir yang sudah dipakai (sinkron dengan Firebase)
let isProcessingPayment = false;
let isSubmittingOrder = false;

// State Integrasi Pembayaran QRIS
let isQrisPaid = false;
let currentQrisSessionId = null;
let qrisCountdownInterval = null;
let cachedStaticQrisPayload = null;

// Jumlah karakter per baris printer thermal (48 untuk kertas lebar 80mm, 32 untuk kertas 58mm)
const RECEIPT_LINE_WIDTH = 48;

let appSettings = {
    storeName: "Sweet Memories",
    cashierName: "Joee",
    slogan: "Dibuat dengan rasa, dikenang selamanya..",
    address: "Jl. Pantura No.6, Kalodran, Kec. Walantaka, Kota Serang, Banten 42183",
    phone: "0853-1955-8384",
    taxRate: 0,
    serviceFee: 0,
    receiptHeader: "Selamat Datang di Sweet Memories!",
    receiptFooter: "Terima kasih atas kunjungannya, datang kembali ya! ♥",
    autoPrint: true,
    soundEnabled: true,
    soundVolume: 70
};

const defaultMenuItems = [
    { 
        id: 1, 
        name: "Donat Jadoel", 
        price: 3500, 
        category: "makanan", 
        img: "pict/img/Donat.png",
        isCustom: true,
        customKey: "donat"
    },
    { id: 2, name: "Bomboloni", price: 4000, category: "makanan", img: "pict/img/Bomboloni.png" },
    { id: 3, name: "Soda Gembira", price: 10000, category: "minuman", img: "pict/img/sodagembira.jpg" },
    { id: 4, name: "Mango Sticky Rice", price: 15000, category: "makanan", img: "pict/img/mangostr.jpg" },
    { id: 5, name: "Kue Sus", price: 4000, category: "makanan", img: "pict/img/kuesus.png" },
    { 
        id: 6, 
        name: "Manik - Manik", 
        price: 15000, 
        category: "aksesoris", 
        img: "pict/img/manikmanik.png",
        isCustom: true,
        customKey: "manik"
    }
];

const defaultCustomProductVariants = {
    manik: {
        modalTitle: "Pilih Jenis Manik - Manik",
        icon: "fa-gem",
        categoryLabel: "Jenis Aksesoris",
        optionLabel: "Varian & Harga",
        categories: {
            "Pilihan Varian": [
                { name: "Keychain", price: 15000 },
                { name: "Gelang", price: 15000 }
            ]
        }
    },
    donat: {    
        modalTitle: "Pilih Rasa Donat Jadoel",
        icon: "fa-cookie-bite",
        categoryLabel: "Kategori Topping",
        optionLabel: "Varian Rasa & Harga",
        categories: {
            "Klasik": [
                { name: "Cokelat Ceres", price: 3500 }
            ]
        }
    }
};

let menuItems = JSON.parse(JSON.stringify(defaultMenuItems));
let customProductVariants = JSON.parse(JSON.stringify(defaultCustomProductVariants));

const formatRupiah = (number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(number || 0);

// ==========================================================================
// MESIN EFEK SUARA (WEB AUDIO API - TANPA FILE AUDIO EKSTERNAL)
// ==========================================================================
let sharedAudioCtx = null;
let masterGainNode = null;

const getAudioContext = () => {
    try {
        if (!sharedAudioCtx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return null;
            sharedAudioCtx = new Ctx();
            masterGainNode = sharedAudioCtx.createGain();
            masterGainNode.connect(sharedAudioCtx.destination);
        }
        if (sharedAudioCtx.state === "suspended") sharedAudioCtx.resume();
        const vol = Math.max(0, Math.min(100, Number(appSettings.soundVolume ?? 70)));
        masterGainNode.gain.value = vol / 100;
        return sharedAudioCtx;
    } catch (e) {
        return null;
    }
};

const playTone = (ctx, { freq, start = 0, dur = 0.25, type = "sine", vol = 0.2, slideTo = null }) => {
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(masterGainNode);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
};

// Suara lonceng logam: gabungan beberapa nada harmonik yang meredup berbeda
const playBell = (ctx, freq, start = 0, dur = 0.9, vol = 0.18) => {
    [[1, 1], [2.76, 0.45], [5.4, 0.2]].forEach(([mult, amp]) => {
        playTone(ctx, {
            freq: freq * mult,
            start,
            dur: Math.max(0.15, dur * (1.15 - mult * 0.12)),
            type: "sine",
            vol: vol * amp
        });
    });
};

// Desis/klik mekanis (untuk efek laci kasir)
const playNoise = (ctx, { start = 0, dur = 0.06, vol = 0.12, freq = 5000 }) => {
    const t0 = ctx.currentTime + start;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = 0.8;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(masterGainNode);
    src.start(t0);
};

const SOUND_PRESETS = {
    // Pop kecil saat produk masuk keranjang
    add: (c) => {
        playTone(c, { freq: 520, dur: 0.09, type: "triangle", vol: 0.2, slideTo: 840 });
    },
    // Suara turun saat item dikurangi
    remove: (c) => {
        playTone(c, { freq: 640, dur: 0.1, type: "triangle", vol: 0.16, slideTo: 380 });
    },
    // Arpeggio naik C-E-G-C + kilau
    success: (c) => {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
            playTone(c, { freq: f, start: i * 0.08, dur: 0.3, type: "triangle", vol: 0.2 });
        });
        playBell(c, 1567.98, 0.34, 0.7, 0.1);
    },
    // "Ka-ching!" mesin kasir: klik mekanis + lonceng + koin
    cash: (c) => {
        playNoise(c, { dur: 0.05, vol: 0.2, freq: 3500 });
        playNoise(c, { start: 0.07, dur: 0.04, vol: 0.14, freq: 2400 });
        playBell(c, 1318.5, 0.14, 1.0, 0.22);
        playBell(c, 1760, 0.22, 1.1, 0.18);
        [2093, 2637, 3136].forEach((f, i) => {
            playTone(c, { freq: f, start: 0.42 + i * 0.06, dur: 0.14, type: "sine", vol: 0.07 });
        });
    },
    // Ding-dong ganda untuk pesanan baru masuk
    order: (c) => {
        playBell(c, 880, 0, 0.9, 0.22);
        playBell(c, 659.25, 0.34, 1.2, 0.22);
        playBell(c, 880, 0.95, 0.9, 0.16);
        playBell(c, 659.25, 1.29, 1.2, 0.16);
    },
    // Buzzer turun untuk error / stok habis
    error: (c) => {
        playTone(c, { freq: 240, dur: 0.18, type: "sawtooth", vol: 0.1, slideTo: 190 });
        playTone(c, { freq: 190, start: 0.21, dur: 0.28, type: "sawtooth", vol: 0.1, slideTo: 130 });
    },
    // Dua nada lembut untuk informasi umum
    info: (c) => {
        playTone(c, { freq: 740, dur: 0.14, type: "sine", vol: 0.16 });
        playTone(c, { freq: 988, start: 0.12, dur: 0.22, type: "sine", vol: 0.16 });
    }
};

const playSound = (name = "info") => {
    if (appSettings.soundEnabled === false) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
        (SOUND_PRESETS[name] || SOUND_PRESETS.info)(ctx);
    } catch (e) {}
};

// ==========================================================================
// STOK PRODUK, BADGE "TERLARIS" & "HABIS"
// ==========================================================================
const LOW_STOCK_THRESHOLD = 5;   // tampil badge "Sisa N" jika stok <= angka ini
const BESTSELLER_TOP_N = 3;      // maksimal produk yang diberi badge Terlaris
const BESTSELLER_MIN_QTY = 5;    // minimal total terjual agar layak dapat badge Terlaris

// Stok kosong/tidak diisi = tanpa batas (tidak dilacak)
const hasTrackedStock = (p) => !!p && p.stock !== undefined && p.stock !== null && p.stock !== "" && !isNaN(Number(p.stock));
const isSoldOut = (p) => hasTrackedStock(p) && Number(p.stock) <= 0;

const pendingKey = (o) => String(o.uid || o.id);
const trxKey = (t) => String(t.uid || t.id);
const makeUid = () => "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Cari ID produk di katalog dari sebuah item keranjang / item transaksi
// (produk custom punya id seperti "donat_Cokelat_Ceres", jadi dicocokkan lewat customKey)
const resolveProductIdFromItem = (item) => {
    if (!item) return null;
    if (item.productId !== undefined && item.productId !== null && item.productId !== "") {
        return Number(item.productId);
    }
    const byId = menuItems.find(p => String(p.id) === String(item.id));
    if (byId) return Number(byId.id);

    const idStr = String(item.id ?? "");
    const byCustom = menuItems.find(p => p.isCustom && p.customKey && idStr.startsWith(p.customKey + "_"));
    if (byCustom) return Number(byCustom.id);

    const nm = String(item.name || "");
    const byName = menuItems.find(p => nm === p.name || nm.startsWith(p.name + " ("));
    return byName ? Number(byName.id) : null;
};

const groupQtyByProduct = (items) => {
    const map = {};
    (items || []).forEach(i => {
        const pid = resolveProductIdFromItem(i);
        if (pid === null) return;
        map[pid] = (map[pid] || 0) + (Number(i.qty) || 0);
    });
    return map;
};

const getCartQtyForProduct = (productId) => {
    return cart.reduce((sum, i) => resolveProductIdFromItem(i) === Number(productId) ? sum + i.qty : sum, 0);
};

const canAddMoreOfProduct = (productId, addQty = 1) => {
    const p = menuItems.find(m => Number(m.id) === Number(productId));
    if (!p || !hasTrackedStock(p)) return true;
    return getCartQtyForProduct(productId) + addQty <= Number(p.stock);
};

const notifyStockLimit = (productId) => {
    const p = menuItems.find(m => Number(m.id) === Number(productId));
    if (!p) return;
    if (isSoldOut(p)) {
        showWebToast(`${p.name} sedang habis.`, "Stok Habis", "error");
    } else {
        showWebToast(`Stok ${p.name} hanya tersisa ${p.stock}.`, "Stok Terbatas", "error");
    }
};

const findStockShortage = (items) => {
    return Object.entries(groupQtyByProduct(items)).map(([pid, need]) => {
        const p = menuItems.find(m => Number(m.id) === Number(pid));
        if (p && hasTrackedStock(p) && need > Number(p.stock)) {
            return { name: p.name, need, have: Math.max(0, Number(p.stock)) };
        }
        return null;
    }).filter(Boolean);
};

// Kurangi stok otomatis setelah transaksi sah (dipanggil saat pembayaran selesai)
const deductStockForItems = (items) => {
    let changed = false;
    const soldOutNow = [];
    Object.entries(groupQtyByProduct(items)).forEach(([pid, qty]) => {
        const p = menuItems.find(m => Number(m.id) === Number(pid));
        if (p && hasTrackedStock(p)) {
            p.stock = Math.max(0, Number(p.stock) - qty);
            changed = true;
            if (p.stock === 0) soldOutNow.push(p.name);
        }
    });
    if (changed) {
        persistCatalog();
        renderMenu();
        renderAdminCatalogTable();
        if (soldOutNow.length > 0) {
            showWebToast(`Stok habis: ${soldOutNow.join(", ")}`, "Produk Habis", "error");
        }
    }
    return changed;
};

// Hitung produk terlaris dari seluruh riwayat transaksi
let publishedBestSellerIds = new Set();
let lastPublishedBestJson = null;

const computeBestSellersFromTransactions = () => {
    const qtyMap = {};
    transactions.forEach(trx => {
        (trx.items || []).forEach(item => {
            const pid = resolveProductIdFromItem(item);
            if (pid === null) return;
            qtyMap[pid] = (qtyMap[pid] || 0) + (Number(item.qty) || 1);
        });
    });
    return new Set(
        Object.entries(qtyMap)
            .filter(([, qty]) => qty >= BESTSELLER_MIN_QTY)
            .sort((a, b) => b[1] - a[1])
            .slice(0, BESTSELLER_TOP_N)
            .map(([pid]) => Number(pid))
    );
};

// Admin: hitung dari transaksi. Tamu: tidak boleh baca transaksi, jadi pakai daftar yang dipublikasikan admin
const computeBestSellerIds = () => {
    return (isAdmin || !db) ? computeBestSellersFromTransactions() : publishedBestSellerIds;
};

const publishBestSellers = () => {
    if (!db || !isAdmin) return;
    const ids = Array.from(computeBestSellersFromTransactions());
    const json = JSON.stringify(ids);
    if (json === lastPublishedBestJson) return;
    lastPublishedBestJson = json;
    db.ref("sweet_memories/bestSellers").set(ids.length ? ids : null);
};

// ==========================================================================
// NOMOR ANTREAN BERURUT (1, 2, 3, ...) - ATOMIK DI FIREBASE + CADANGAN LOKAL
// ==========================================================================
const QUEUE_LOCAL_KEY = "sweet_memories_queue_counter";

const updateQueueCounterLabel = () => {
    const el = document.getElementById("queueCounterLabel");
    if (el) el.innerHTML = `Nomor antrean berikutnya: <strong>${queueCounter + 1}</strong>`;
};

const setQueueCounterLocal = (n) => {
    queueCounter = Number(n) || 0;
    try { localStorage.setItem(QUEUE_LOCAL_KEY, String(queueCounter)); } catch (e) {}
    updateQueueCounterLabel();
};

const getNextQueueNumber = () => new Promise((resolve) => {
    let settled = false;
    const finish = (n) => {
        if (settled) return;
        settled = true;
        setQueueCounterLocal(n);
        resolve(n);
    };
    const fallback = () => {
        const local = Number(localStorage.getItem(QUEUE_LOCAL_KEY)) || 0;
        finish(Math.max(local, queueCounter) + 1);
    };

    if (!db) { fallback(); return; }

    const timer = setTimeout(fallback, 4000);
    db.ref("sweet_memories/queueCounter").transaction(
        (current) => (Number(current) || 0) + 1,
        (error, committed, snapshot) => {
            clearTimeout(timer);
            if (error || !committed || !snapshot) { fallback(); return; }
            finish(Number(snapshot.val()));
        },
        false
    );
});

const resetQueueCounter = () => {
    setQueueCounterLocal(0);
    if (db) db.ref("sweet_memories/queueCounter").set(0);
};

// ==========================================================================
// UI TAMBAHAN (DISUNTIKKAN LEWAT JS: STYLE BADGE, FIELD STOK, TAB SUARA & ANTREAN)
// ==========================================================================
const syncEnhancementControls = () => {
    const snd = document.getElementById("cfgSoundEnabled");
    const vol = document.getElementById("cfgSoundVolume");
    const volLabel = document.getElementById("cfgSoundVolumeLabel");
    if (snd) snd.checked = appSettings.soundEnabled !== false;
    if (vol) vol.value = Number(appSettings.soundVolume ?? 70);
    if (volLabel) volLabel.textContent = `${Number(appSettings.soundVolume ?? 70)}%`;
    updateQueueCounterLabel();
    applyEventClosedState();
};

// ==========================================================================
// STATUS EVENT: LAYAR "EVENT SELESAI" UNTUK MODE TAMU (ON/OFF DARI PENGATURAN ADMIN)
// ==========================================================================
const DEFAULT_EVENT_MESSAGE = "Bazar kami sudah selesai dan pemesanan telah ditutup. Terima kasih sudah mampir, berbelanja, dan menjadi bagian dari cerita Sweet Memories!";
let eventPreview = false;
let eventOverlayEl = null;
let eventRibbonEl = null;
let eventOverlayWasShown = false;

const injectEventClosedStyles = () => {
    if (document.getElementById("eventClosedStyles")) return;
    const style = document.createElement("style");
    style.id = "eventClosedStyles";
    style.textContent = `
        html.event-closed-lock, html.event-closed-lock body { overflow: hidden; }
        html.event-closed-lock #promoPosterModal { display: none !important; }
        #eventClosedOverlay { position: fixed; inset: 0; z-index: 900; display: none; overflow: hidden; overscroll-behavior: none; touch-action: none;
            background: radial-gradient(1200px 700px at 15% 10%, #7A4A3E 0%, transparent 60%), radial-gradient(900px 600px at 90% 95%, #5C3830 0%, transparent 60%), linear-gradient(160deg, #2D1916 0%, #4A2E2B 55%, #38211F 100%); }
        #eventClosedOverlay.show { display: block; animation: ecFadeIn 0.5s ease both; }
        #eventClosedOverlay .ec-bg { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
        #eventClosedOverlay .ec-stage { position: absolute; inset: 0; display: flex; padding: 20px 16px 56px; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; touch-action: pan-y; }
        #eventClosedOverlay .ec-glow { position: absolute; border-radius: 50%; filter: blur(70px); opacity: 0.45; pointer-events: none; }
        #eventClosedOverlay .ec-glow-a { width: 340px; height: 340px; background: #FFD54F; top: -90px; right: -70px; animation: ecDrift 11s ease-in-out infinite alternate; }
        #eventClosedOverlay .ec-glow-b { width: 300px; height: 300px; background: #C97B63; bottom: -100px; left: -80px; animation: ecDrift 13s ease-in-out infinite alternate-reverse; }
        #eventClosedOverlay .ec-sparks { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
        #eventClosedOverlay .ec-spark { position: absolute; bottom: -20px; border-radius: 50%; background: #FFD54F; box-shadow: 0 0 10px 2px rgba(255, 213, 79, 0.65); opacity: 0; animation: ecRise linear infinite; }
        #eventClosedOverlay .ec-card { position: relative; width: min(100%, 440px); margin: auto; text-align: center; padding: 30px 26px 24px; border-radius: 26px; outline: none;
            background: linear-gradient(180deg, #FFFBF4 0%, #FBF1E4 100%); color: #2D1916;
            border: 1px solid rgba(255, 213, 79, 0.55); box-shadow: 0 30px 70px rgba(0, 0, 0, 0.45), 0 0 0 6px rgba(255, 213, 79, 0.08);
            animation: ecCardIn 0.7s cubic-bezier(0.2, 0.9, 0.3, 1.1) 0.1s both; }
        #eventClosedOverlay .ec-logo-wrap { width: 88px; height: 88px; margin: 0 auto 14px; border-radius: 50%; display: grid; place-items: center; background: #FFFBF4;
            border: 3px solid #FFD54F; box-shadow: 0 12px 28px rgba(0, 0, 0, 0.3); animation: ecFloat 4.5s ease-in-out infinite; }
        #eventClosedOverlay .ec-logo { width: 68px; height: 68px; object-fit: contain; border-radius: 50%; }
        #eventClosedOverlay .ec-pill { display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px; border-radius: 999px; font-size: 0.74rem; font-weight: 800; letter-spacing: 1.4px; text-transform: uppercase;
            color: #FFF3E0; background: linear-gradient(135deg, #4A2E2B, #7A4A3E); box-shadow: 0 6px 14px rgba(74, 46, 43, 0.3); }
        #eventClosedOverlay h1 { margin: 16px 0 0; font-family: Georgia, "Times New Roman", serif; font-weight: 700; font-size: clamp(1.7rem, 6.2vw, 2.2rem); line-height: 1.15; color: #4A2E2B; }
        #eventClosedOverlay h1 span { background: linear-gradient(100deg, #9E5E4E 0%, #D99A2B 40%, #9E5E4E 80%); background-size: 220% 100%; -webkit-background-clip: text; background-clip: text; color: transparent; animation: ecShimmer 4s linear infinite; }
        #eventClosedOverlay .ec-divider { display: flex; align-items: center; gap: 12px; margin: 16px auto 14px; width: 70%; color: #D99A2B; font-size: 0.8rem; }
        #eventClosedOverlay .ec-divider::before, #eventClosedOverlay .ec-divider::after { content: ""; flex: 1; height: 1px; background: linear-gradient(90deg, transparent, #D9B77A, transparent); }
        #eventClosedOverlay .ec-msg { font-size: 0.95rem; line-height: 1.65; color: #6B514B; margin: 0 auto; max-width: 36ch; white-space: pre-line; }
        #eventClosedOverlay .ec-chips { display: flex; justify-content: center; gap: 8px; margin: 18px 0 20px; }
        #eventClosedOverlay .ec-chips span { flex: 1 1 0; min-width: 0; justify-content: center; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; padding: 8px 10px; border-radius: 999px; font-size: 0.76rem; font-weight: 700; color: #4A2E2B; background: #F4EAE1; border: 1px solid #E6D9CE; }
        #eventClosedOverlay .ec-chips span:first-child { color: #A63C3C; background: rgba(192, 74, 74, 0.1); border-color: rgba(192, 74, 74, 0.25); }
        #eventClosedOverlay .ec-btn { display: inline-flex; align-items: center; justify-content: center; gap: 9px; width: 100%; padding: 13px 18px; border-radius: 14px; text-decoration: none; font-weight: 800; font-size: 0.92rem; color: #2D1916;
            background: linear-gradient(135deg, #FFD54F, #F2B632); box-shadow: 0 10px 22px rgba(217, 154, 43, 0.4); transition: transform 0.16s ease, box-shadow 0.16s ease; }
        #eventClosedOverlay .ec-btn:hover { transform: translateY(-2px); box-shadow: 0 14px 26px rgba(217, 154, 43, 0.5); }
        #eventClosedOverlay .ec-foot { margin-top: 18px; display: grid; gap: 2px; font-size: 0.74rem; color: #8C746D; }
        #eventClosedOverlay .ec-foot strong { color: #4A2E2B; font-size: 0.82rem; letter-spacing: 0.4px; }
        #eventClosedOverlay .ec-admin { position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); background: transparent; border: none; cursor: pointer; font: inherit; font-size: 0.72rem; font-weight: 600;
            color: rgba(255, 243, 224, 0.55); padding: 8px 14px; border-radius: 999px; transition: color 0.16s ease, background 0.16s ease; }
        #eventClosedOverlay .ec-admin:hover { color: #FFF3E0; background: rgba(255, 255, 255, 0.1); }
        .ec-admin-ribbon { position: fixed; left: 14px; bottom: 14px; z-index: 850; display: none; align-items: center; gap: 9px; padding: 9px 14px; border-radius: 999px; pointer-events: none;
            font-size: 0.76rem; font-weight: 700; color: #FFF3E0; background: rgba(45, 25, 22, 0.92); border: 1px solid rgba(255, 213, 79, 0.5); box-shadow: 0 8px 20px rgba(0, 0, 0, 0.3); }
        .ec-admin-ribbon.show { display: inline-flex; }
        .ec-admin-ribbon i { color: #FFD54F; animation: ecPulse 1.8s ease-in-out infinite; }
        .ec-status-pill { display: inline-flex; align-items: center; gap: 8px; padding: 7px 14px; border-radius: 999px; font-size: 0.8rem; font-weight: 800; }
        .ec-status-pill.on { color: #A63C3C; background: rgba(192, 74, 74, 0.12); border: 1px solid rgba(192, 74, 74, 0.3); }
        .ec-status-pill.off { color: #3C6B4A; background: rgba(74, 124, 89, 0.12); border: 1px solid rgba(74, 124, 89, 0.3); }
        @keyframes ecFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes ecCardIn { from { opacity: 0; transform: translateY(26px) scale(0.94); } to { opacity: 1; transform: none; } }
        @keyframes ecFloat { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
        @keyframes ecShimmer { to { background-position: -220% 0; } }
        @keyframes ecDrift { from { transform: translate(0, 0) scale(1); } to { transform: translate(30px, 24px) scale(1.12); } }
        @keyframes ecRise { 0% { transform: translateY(0) scale(0.6); opacity: 0; } 12% { opacity: 0.95; } 100% { transform: translateY(-105vh) scale(1.1); opacity: 0; } }
        @keyframes ecPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
        @media (max-width: 420px) {
            #eventClosedOverlay .ec-stage { padding: 16px 14px 52px; }
            #eventClosedOverlay .ec-card { padding: 26px 20px 20px; border-radius: 22px; }
            #eventClosedOverlay .ec-logo-wrap { width: 78px; height: 78px; }
            #eventClosedOverlay .ec-logo { width: 58px; height: 58px; }
            #eventClosedOverlay .ec-chips span { font-size: 0.68rem; padding: 7px 8px; gap: 5px; }
            #eventClosedOverlay .ec-msg { font-size: 0.9rem; }
        }
        @media (max-height: 620px) {
            #eventClosedOverlay .ec-logo-wrap { display: none; }
        }
        @media (prefers-reduced-motion: reduce) {
            #eventClosedOverlay *, #eventClosedOverlay { animation: none !important; }
            .ec-admin-ribbon i { animation: none; }
            #eventClosedOverlay .ec-spark { display: none; }
        }
        @media print { #eventClosedOverlay, .ec-admin-ribbon { display: none !important; } }
    `;
    document.head.appendChild(style);
};

const buildEventClosedOverlay = () => {
    if (eventOverlayEl) return eventOverlayEl;
    injectEventClosedStyles();

    const sparks = Array.from({ length: 18 }, () => {
        const size = 3 + Math.random() * 5;
        return `<span class="ec-spark" style="left:${(Math.random() * 100).toFixed(1)}%; width:${size.toFixed(1)}px; height:${size.toFixed(1)}px; animation-duration:${(7 + Math.random() * 9).toFixed(1)}s; animation-delay:${(-Math.random() * 14).toFixed(1)}s;"></span>`;
    }).join("");

    const el = document.createElement("div");
    el.id = "eventClosedOverlay";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-modal", "true");
    el.setAttribute("aria-labelledby", "ecTitle");
    el.innerHTML = `
        <div class="ec-bg">
            <div class="ec-glow ec-glow-a"></div>
            <div class="ec-glow ec-glow-b"></div>
            <div class="ec-sparks">${sparks}</div>
        </div>
        <div class="ec-stage">
        <div class="ec-card" tabindex="-1">
            <div class="ec-logo-wrap">
                <img src="pict/logo/LOGO.png" alt="" class="ec-logo" onerror="this.style.display='none'">
            </div>
            <span class="ec-pill"><i class="fa-solid fa-flag-checkered"></i> Event Selesai</span>
            <h1 id="ecTitle">Terima Kasih,<br><span>Sampai Jumpa!</span></h1>
            <div class="ec-divider"><i class="fa-solid fa-heart"></i></div>
            <p class="ec-msg" id="ecMessage"></p>
            <div class="ec-chips">
                <span><i class="fa-solid fa-ban"></i> Pemesanan ditutup</span>
                <span><i class="fa-solid fa-mug-hot"></i> Sampai jumpa lagi</span>
            </div>
            <a class="ec-btn" id="ecContact" target="_blank" rel="noopener" style="display:none;">
                <i class="fa-brands fa-whatsapp"></i> Hubungi Kami
            </a>
            <div class="ec-foot">
                <strong id="ecStore"></strong>
                <span id="ecSlogan"></span>
            </div>
        </div>
        </div>
        <button type="button" class="ec-admin" id="ecAdminBtn"></button>
    `;
    document.body.appendChild(el);

    el.querySelector("#ecAdminBtn").addEventListener("click", () => {
        if (eventPreview) {
            eventPreview = false;
            applyEventClosedState();
        } else {
            const btnAuth = document.getElementById("btnAdminAuth");
            if (btnAuth) btnAuth.click();
        }
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && eventPreview) {
            eventPreview = false;
            applyEventClosedState();
        }
    });

    eventOverlayEl = el;
    return el;
};

const applyEventClosedState = () => {
    const closed = appSettings.eventClosed === true;
    const guestLocked = closed && !isAdmin;
    const showOverlay = guestLocked || (eventPreview && isAdmin);

    // Sinkron kontrol di Pengaturan (Admin)
    const toggle = document.getElementById("cfgEventClosed");
    if (toggle) toggle.checked = closed;
    const msgInput = document.getElementById("cfgEventMessage");
    if (msgInput && document.activeElement !== msgInput) msgInput.value = appSettings.eventMessage || "";
    const pill = document.getElementById("eventStatusInfo");
    if (pill) {
        pill.className = "ec-status-pill " + (closed ? "on" : "off");
        pill.innerHTML = closed
            ? `<i class="fa-solid fa-circle-xmark"></i> Event SELESAI - tamu tidak bisa memesan`
            : `<i class="fa-solid fa-circle-check"></i> Event BERLANGSUNG - tamu bisa memesan`;
    }

    // Pita info untuk Admin saat event ditutup
    if (closed && isAdmin) {
        if (!eventRibbonEl) {
            injectEventClosedStyles();
            eventRibbonEl = document.createElement("div");
            eventRibbonEl.className = "ec-admin-ribbon";
            eventRibbonEl.innerHTML = `<i class="fa-solid fa-lock"></i> Event Selesai &bull; Pemesanan tamu ditutup`;
            document.body.appendChild(eventRibbonEl);
        }
        eventRibbonEl.classList.add("show");
    } else if (eventRibbonEl) {
        eventRibbonEl.classList.remove("show");
    }

    // Poster promo tidak boleh muncul di balik/di atas layar Event Selesai
    if (showOverlay) {
        const closePoster = () => {
            const closeBtn = document.getElementById("btnClosePromoModal");
            if (closeBtn) closeBtn.click();
            const pm = document.getElementById("promoPosterModal");
            if (pm) pm.classList.remove("active");
        };
        closePoster();
        setTimeout(closePoster, 700);
    }

    // Layar "Event Selesai" untuk Tamu (atau pratinjau Admin)
    if (!showOverlay && !eventOverlayEl) return;
    const el = buildEventClosedOverlay();

    const setText = (id, text) => { const n = el.querySelector(id); if (n) n.textContent = text; };
    setText("#ecMessage", (appSettings.eventMessage || "").trim() || DEFAULT_EVENT_MESSAGE);
    setText("#ecStore", appSettings.storeName || "Sweet Memories");
    setText("#ecSlogan", appSettings.slogan || "");
    setText("#ecAdminBtn", eventPreview ? "Tutup Pratinjau (Esc)" : "Login Admin");

    const contact = el.querySelector("#ecContact");
    const digits = String(appSettings.phone || "").replace(/\D/g, "");
    if (contact) {
        if (digits.length >= 8) {
            const wa = digits.startsWith("0") ? "62" + digits.slice(1) : digits;
            contact.href = `https://wa.me/${wa}?text=${encodeURIComponent("Halo " + (appSettings.storeName || "Sweet Memories") + ", saya ingin bertanya setelah event selesai.")}`;
            contact.style.display = "";
        } else {
            contact.style.display = "none";
        }
    }

    el.classList.toggle("show", showOverlay);
    document.documentElement.classList.toggle("event-closed-lock", showOverlay);
    if (showOverlay && !eventOverlayWasShown) {
        const card = el.querySelector(".ec-card");
        if (card) card.focus({ preventScroll: true });
    }
    eventOverlayWasShown = showOverlay;
};

// Simpan perubahan status event langsung (tanpa menunggu tombol Simpan) agar tamu ikut berubah real-time
const saveEventSetting = (patch) => {
    if (!isAdmin) return;
    Object.assign(appSettings, patch);
    try { localStorage.setItem("sweet_memories_settings", JSON.stringify(appSettings)); } catch (e) {}
    if (db) db.ref("sweet_memories/settings").update(patch);
    applyEventClosedState();
};

const injectEventStatusUI = () => {
    const tabData = document.querySelector('.setting-tab[data-tab="tab-data"]');
    const panelData = document.getElementById("tab-data");
    if (!tabData || !panelData || document.getElementById("tab-event")) return;

    const tabBtn = document.createElement("button");
    tabBtn.className = "setting-tab";
    tabBtn.dataset.tab = "tab-event";
    tabBtn.innerHTML = `<i class="fa-solid fa-flag-checkered"></i> Status Event`;
    tabData.insertAdjacentElement("beforebegin", tabBtn);

    const panel = document.createElement("div");
    panel.className = "setting-panel";
    panel.id = "tab-event";
    panel.innerHTML = `
        <h3>Status Event</h3>
        <div class="form-grid">
            <div class="form-group full-width">
                <span id="eventStatusInfo" class="ec-status-pill off"></span>
            </div>
            <div class="form-group full-width">
                <div class="switch-group">
                    <span>
                        <strong>Event Selesai (Tutup Pemesanan)</strong><br>
                        <small style="color: var(--text-secondary);">Jika aktif, Mode Tamu menampilkan layar "Event Selesai" dan tidak bisa memesan. Admin tetap bekerja normal.</small>
                    </span>
                    <label class="toggle-switch">
                        <input type="checkbox" id="cfgEventClosed">
                        <span class="slider"></span>
                    </label>
                </div>
            </div>
            <div class="form-group full-width">
                <label>Pesan untuk Tamu <small style="font-weight:400; opacity:0.75;">(kosongkan = pesan bawaan)</small></label>
                <textarea id="cfgEventMessage" class="input-meta" rows="3" maxlength="220" style="resize: vertical;" placeholder="${DEFAULT_EVENT_MESSAGE}"></textarea>
            </div>
            <div class="form-group full-width">
                <button type="button" class="btn-secondary" id="btnPreviewEventClosed" style="width:auto; padding:9px 16px;">
                    <i class="fa-solid fa-eye"></i> Pratinjau Tampilan Tamu
                </button>
                <small style="display:block; margin-top:8px; color: var(--text-secondary);">Perubahan status event langsung aktif di semua perangkat tamu, tanpa perlu menekan tombol Simpan.</small>
            </div>
        </div>
    `;
    panelData.insertAdjacentElement("beforebegin", panel);

    panel.querySelector("#cfgEventClosed").addEventListener("change", (e) => {
        if (!isAdmin) { e.target.checked = appSettings.eventClosed === true; return; }
        const closed = e.target.checked;
        saveEventSetting({ eventClosed: closed });
        showWebToast(
            closed ? "Event ditandai SELESAI. Tamu tidak bisa memesan lagi." : "Event dibuka kembali. Tamu bisa memesan.",
            "Status Event",
            closed ? "info" : "success"
        );
    });
    panel.querySelector("#cfgEventMessage").addEventListener("change", (e) => {
        saveEventSetting({ eventMessage: e.target.value.trim() });
    });
    panel.querySelector("#btnPreviewEventClosed").addEventListener("click", () => {
        eventPreview = true;
        applyEventClosedState();
    });

    applyEventClosedState();
};

const injectEnhancementUI = () => {
    // 1) Style badge menu & kontrol baru
    if (!document.getElementById("enhancementStyles")) {
        const style = document.createElement("style");
        style.id = "enhancementStyles";
        style.textContent = `
            .menu-badges { position: absolute; top: 16px; left: 16px; display: flex; flex-direction: column; gap: 5px; z-index: 2; pointer-events: none; }
            .menu-badge { display: inline-flex; align-items: center; gap: 5px; width: fit-content; font-size: 0.66rem; font-weight: 800; letter-spacing: 0.3px; padding: 4px 9px; border-radius: 999px; color: #fff; box-shadow: 0 3px 8px rgba(0,0,0,0.25); }
            .menu-badge.best { background: linear-gradient(135deg, #F59E0B, #EA580C); animation: badgePulse 2.2s ease-in-out infinite; }
            .menu-badge.soldout { background: #C04A4A; }
            .menu-badge.low { background: #FFF; color: #C04A4A; border: 1px solid #C04A4A; box-shadow: none; }
            .menu-stock-chip { position: absolute; top: 16px; right: 16px; z-index: 2; pointer-events: none; font-size: 0.64rem; font-weight: 700; padding: 3px 8px; border-radius: 999px; background: rgba(255,255,255,0.92); color: #4A2E2B; border: 1px solid #E6D9CE; }
            .menu-card.sold-out { cursor: not-allowed; }
            .menu-card.sold-out::after { display: none; }
            .menu-card.sold-out:hover { transform: translateZ(0); border-color: var(--border-color); }
            .menu-card.sold-out .menu-img { filter: grayscale(1); }
            .menu-card.sold-out .menu-info { opacity: 0.55; }
            .menu-soldout-veil { position: absolute; top: 10px; left: 10px; right: 10px; height: 112px; border-radius: 10px; background: rgba(30, 20, 18, 0.5); pointer-events: none; z-index: 1; }
            @keyframes badgePulse { 0%, 100% { transform: scale(1); } 50% { transform: scale(1.07); } }
            .sound-test-row { display: flex; flex-wrap: wrap; gap: 8px; }
            .sound-test-row .btn-secondary { width: auto; padding: 8px 12px; font-size: 0.78rem; }
            #cfgSoundVolume { width: 100%; accent-color: var(--accent-light); }
        `;
        document.head.appendChild(style);
    }

    // 2) Field stok di editor produk
    const priceInput = document.getElementById("editProductPrice");
    if (priceInput && !document.getElementById("editProductStock")) {
        const priceGroup = priceInput.closest(".form-group");
        if (priceGroup) {
            const stockGroup = document.createElement("div");
            stockGroup.className = "form-group";
            stockGroup.innerHTML = `
                <label>Stok Tersedia <small style="font-weight:400; opacity:0.75;">(kosongkan = tanpa batas)</small></label>
                <input type="number" id="editProductStock" class="input-meta" min="0" step="1" placeholder="Contoh: 24">
            `;
            priceGroup.insertAdjacentElement("afterend", stockGroup);
        }
    }

    // 3) Tab pengaturan baru: Suara & Antrean
    const tabData = document.querySelector('.setting-tab[data-tab="tab-data"]');
    const panelData = document.getElementById("tab-data");
    if (tabData && panelData && !document.getElementById("tab-suara")) {
        const tabBtn = document.createElement("button");
        tabBtn.className = "setting-tab";
        tabBtn.dataset.tab = "tab-suara";
        tabBtn.innerHTML = `<i class="fa-solid fa-volume-high"></i> Suara & Antrean`;
        tabData.insertAdjacentElement("beforebegin", tabBtn);

        const panel = document.createElement("div");
        panel.className = "setting-panel";
        panel.id = "tab-suara";
        panel.innerHTML = `
            <h3>Nomor Antrean</h3>
            <div class="form-grid">
                <div class="form-group full-width">
                    <div class="switch-group">
                        <span id="queueCounterLabel">Nomor antrean berikutnya: <strong>1</strong></span>
                        <button type="button" class="btn-danger-outline" id="btnResetQueue" style="width:auto; padding:8px 14px;">
                            <i class="fa-solid fa-rotate-left"></i> Reset ke 1
                        </button>
                    </div>
                </div>
            </div>

            <h3 style="margin-top: 24px;">Efek Suara</h3>
            <div class="form-grid">
                <div class="form-group full-width">
                    <div class="switch-group">
                        <span>Aktifkan Efek Suara</span>
                        <label class="toggle-switch">
                            <input type="checkbox" id="cfgSoundEnabled" checked>
                            <span class="slider"></span>
                        </label>
                    </div>
                </div>
                <div class="form-group full-width">
                    <label>Volume: <strong id="cfgSoundVolumeLabel">70%</strong></label>
                    <input type="range" id="cfgSoundVolume" min="0" max="100" step="5" value="70">
                </div>
                <div class="form-group full-width">
                    <label>Coba Suara</label>
                    <div class="sound-test-row">
                        <button type="button" class="btn-secondary" data-sound-test="add"><i class="fa-solid fa-cart-plus"></i> Tambah</button>
                        <button type="button" class="btn-secondary" data-sound-test="cash"><i class="fa-solid fa-cash-register"></i> Ka-ching</button>
                        <button type="button" class="btn-secondary" data-sound-test="order"><i class="fa-solid fa-bell"></i> Pesanan Baru</button>
                        <button type="button" class="btn-secondary" data-sound-test="success"><i class="fa-solid fa-circle-check"></i> Sukses</button>
                        <button type="button" class="btn-secondary" data-sound-test="error"><i class="fa-solid fa-triangle-exclamation"></i> Error</button>
                    </div>
                </div>
            </div>
        `;
        panelData.insertAdjacentElement("beforebegin", panel);

        const sndEl = panel.querySelector("#cfgSoundEnabled");
        const volEl = panel.querySelector("#cfgSoundVolume");
        const volLabel = panel.querySelector("#cfgSoundVolumeLabel");

        sndEl.addEventListener("change", () => { appSettings.soundEnabled = sndEl.checked; });
        volEl.addEventListener("input", () => {
            appSettings.soundVolume = Number(volEl.value);
            volLabel.textContent = `${volEl.value}%`;
        });
        panel.querySelectorAll("[data-sound-test]").forEach(btn => {
            btn.addEventListener("click", () => playSound(btn.dataset.soundTest));
        });

        panel.querySelector("#btnResetQueue").addEventListener("click", () => {
            if (!isAdmin) return;
            const pendingNote = pendingOrders.length > 0
                ? ` Masih ada ${pendingOrders.length} pesanan pending dengan nomor lama.`
                : "";
            showWebConfirm(
                `Reset nomor antrean? Pesanan berikutnya akan kembali dimulai dari nomor 1.${pendingNote}`,
                "Reset Nomor Antrean",
                () => {
                    resetQueueCounter();
                    showWebAlert("Nomor antrean berhasil di-reset. Pesanan berikutnya mulai dari nomor 1.", "Antrean Di-reset", "success");
                }
            );
        });
    }

    // 4) Tombol Export PDF di samping tombol Export Excel
    const btnExcelEl = document.getElementById("btnExportExcel");
    if (btnExcelEl && !document.getElementById("btnExportPdf")) {
        const wrap = document.createElement("div");
        wrap.style.cssText = "display:flex; gap:8px; flex-wrap:wrap; align-items:center;";
        btnExcelEl.insertAdjacentElement("beforebegin", wrap);
        wrap.appendChild(btnExcelEl);

        const btnPdf = document.createElement("button");
        btnPdf.className = "btn-excel";
        btnPdf.id = "btnExportPdf";
        btnPdf.style.background = "#B23A3A";
        btnPdf.innerHTML = `<i class="fa-solid fa-file-pdf"></i> Export Laporan PDF`;
        wrap.appendChild(btnPdf);
    }

    // 5) Panel "Tambah / Atur Stok Cepat" di tab Kelola Produk
    const catalogBody = document.getElementById("adminCatalogTableBody");
    if (catalogBody && !document.getElementById("stockManagerBody")) {
        const catalogCard = catalogBody.closest(".table-card");
        if (catalogCard) {
            const box = document.createElement("div");
            box.innerHTML = `
                <h3 style="margin: 22px 0 6px; border: none; padding: 0;">Tambah & Atur Stok Cepat</h3>
                <p style="font-size: 0.78rem; color: var(--text-secondary); margin-bottom: 12px;">
                    Stok berkurang otomatis setiap ada penjualan. Isi jumlah lalu pilih <strong>Tambah</strong> untuk restok,
                    atau <strong>Set</strong> untuk mengganti total stok (misalnya setelah hitung ulang di bazar).
                </p>
                <div class="table-card" style="margin-top: 0; padding: 10px;">
                    <table class="data-table" style="margin-top: 0;">
                        <thead>
                            <tr>
                                <th>Produk</th>
                                <th>Stok Saat Ini</th>
                                <th>Jumlah</th>
                                <th>Aksi</th>
                            </tr>
                        </thead>
                        <tbody id="stockManagerBody"></tbody>
                    </table>
                </div>
            `;
            catalogCard.insertAdjacentElement("afterend", box);
            renderStockManager();
        }
    }

    // 6) Buka kunci audio browser pada interaksi pertama (kebijakan autoplay)
    document.addEventListener("pointerdown", () => getAudioContext(), { once: true });
};

// ==========================================================================
// CONVERTER QRIS STATIS KE QRIS DINAMIS (NOMINAL OTOMATIS + CRC16)
// ==========================================================================
const computeQrisCRC16 = (str) => {
    let crc = 0xFFFF;
    for (let i = 0; i < str.length; i++) {
        crc ^= str.charCodeAt(i) << 8;
        for (let j = 0; j < 8; j++) {
            if ((crc & 0x8000) !== 0) {
                crc = (crc << 1) ^ 0x1021;
            } else {
                crc <<= 1;
            }
        }
    }
    return (crc & 0xFFFF).toString(16).toUpperCase().padStart(4, "0");
};

const buildDynamicQrisString = (staticPayload, amount) => {
    let base = staticPayload.slice(0, -4);
    base = base.replace("010211", "010212");

    const amountStr = String(Math.round(Number(amount) || 0));
    const tag54Length = String(amountStr.length).padStart(2, "0");
    const tag54 = `54${tag54Length}${amountStr}`;

    const countryIdx = base.indexOf("5802ID");
    let dynamicWithoutCrc = "";
    if (countryIdx !== -1) {
        dynamicWithoutCrc = base.slice(0, countryIdx) + tag54 + base.slice(countryIdx);
    } else {
        dynamicWithoutCrc = base + tag54;
    }

    const newCrc = computeQrisCRC16(dynamicWithoutCrc);
    return dynamicWithoutCrc + newCrc;
};

const extractStaticQrisFromImage = (imgSrc) => {
    return new Promise((resolve, reject) => {
        if (cachedStaticQrisPayload) {
            resolve(cachedStaticQrisPayload);
            return;
        }
        const img = new Image();
        img.crossOrigin = "Anonymous";
        img.onload = () => {
            try {
                const canvas = document.createElement("canvas");
                canvas.width = img.width;
                canvas.height = img.height;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, img.width, img.height);
                const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

                if (typeof jsQR !== "undefined") {
                    const code = jsQR(imageData.data, imageData.width, imageData.height);
                    if (code && code.data && code.data.startsWith("000201")) {
                        cachedStaticQrisPayload = code.data;
                        resolve(code.data);
                        return;
                    }
                }
                reject(new Error("Gagal membaca QRIS dari gambar."));
            } catch (err) {
                reject(err);
            }
        };
        img.onerror = () => reject(new Error("File gambar QRIS tidak ditemukan."));
        img.src = imgSrc;
    });
};

const renderDynamicQrisCode = async (amount) => {
    const canvasContainer = document.getElementById("dynamicQrisCanvas");
    const fallbackImg = document.getElementById("qrisImage");
    const nominalBadge = document.getElementById("qrisNominalBadge");

    if (!canvasContainer) return;
    canvasContainer.innerHTML = "";

    try {
        const staticString = await extractStaticQrisFromImage("pict/img/QRISBarcode.jpeg");
        const dynamicString = buildDynamicQrisString(staticString, amount);

        if (typeof QRCode !== "undefined") {
            canvasContainer.style.display = "flex";
            if (fallbackImg) fallbackImg.style.display = "none";

            const wrapper = document.createElement("div");
            wrapper.style.cssText = "background:#fff; padding:8px; border-radius:10px; border:1px solid var(--border-color); display:inline-block;";
            canvasContainer.appendChild(wrapper);

            new QRCode(wrapper, {
                text: dynamicString,
                width: 175,
                height: 175,
                colorDark: "#000000",
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.M
            });

            if (nominalBadge) {
                nominalBadge.textContent = `✓ Nominal otomatis terkunci: ${formatRupiah(amount)}`;
            }
        } else {
            throw new Error("Library QRCode belum termuat.");
        }
    } catch (err) {
        canvasContainer.style.display = "none";
        if (fallbackImg) {
            fallbackImg.style.display = "inline-block";
            fallbackImg.src = "pict/img/QRISBarcode.jpeg";
        }
        if (nominalBadge) {
            nominalBadge.textContent = `Pastikan nominal transfer: ${formatRupiah(amount)}`;
        }
    }
};

// ==========================================================================
// CETAK LANGSUNG KE PRINTER THERMAL BLUETOOTH (ESC/POS)
// ==========================================================================
const connectBluetoothPrinter = async () => {
    if (!navigator.bluetooth) {
        throw new Error("Browser ini tidak mendukung Bluetooth langsung. Gunakan Google Chrome di Android/Windows.");
    }

    if (btPrinterCharacteristic && btPrinterCharacteristic.service && btPrinterCharacteristic.service.device.gatt.connected) {
        return btPrinterCharacteristic;
    }

    const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [
            "000018f0-0000-1000-8000-00805f9b34fb",
            "0000ff00-0000-1000-8000-00805f9b34fb",
            "49535343-fe7d-4ae5-8fa9-9fafd205e455",
            "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
            "0000ae30-0000-1000-8000-00805f9b34fb"
        ]
    });

    const server = await device.gatt.connect();
    const services = await server.getPrimaryServices();

    for (const service of services) {
        const characteristics = await service.getCharacteristics();
        for (const char of characteristics) {
            if (char.properties.write || char.properties.writeWithoutResponse) {
                btPrinterCharacteristic = char;
                return char;
            }
        }
    }

    throw new Error("Port cetak Bluetooth printer tidak ditemukan.");
};

const formatReceiptLine = (left, right, width = RECEIPT_LINE_WIDTH) => {
    const l = String(left || "");
    const r = String(right || "");
    if (l.length + r.length + 1 > width) {
        return l.slice(0, Math.max(0, width - r.length - 1)) + " " + r + "\n";
    }
    const spaceCount = width - l.length - r.length;
    return l + " ".repeat(spaceCount) + r + "\n";
};

const wrapReceiptText = (text, width = RECEIPT_LINE_WIDTH) => {
    const words = String(text || "").split(/\s+/);
    let lines = [];
    let currentLine = "";

    words.forEach(word => {
        if ((currentLine + (currentLine ? " " : "") + word).length <= width) {
            currentLine += (currentLine ? " " : "") + word;
        } else {
            if (currentLine) lines.push(currentLine);
            currentLine = word;
        }
    });
    if (currentLine) lines.push(currentLine);
    return lines.join("\n") + "\n";
};

const buildEscPosReceipt = (trx, width = RECEIPT_LINE_WIDTH) => {
    const ESC = "\x1B";
    const GS = "\x1D";
    const INIT = ESC + "@";
    const CENTER = ESC + "a\x01";
    const LEFT = ESC + "a\x00";
    const BOLD_ON = ESC + "E\x01";
    const BOLD_OFF = ESC + "E\x00";
    const DOUBLE_HW = GS + "!\x11";
    const NORMAL_SIZE = GS + "!\x00";
    const CUT = GS + "V\x41\x03";

    const line = "-".repeat(width) + "\n";
    const dline = "=".repeat(width) + "\n";
    const rp = (n) => "Rp " + (Number(n) || 0).toLocaleString("id-ID");

    let text = INIT;
    text += CENTER + BOLD_ON + DOUBLE_HW + appSettings.storeName.toUpperCase() + "\n" + NORMAL_SIZE + BOLD_OFF;
    text += wrapReceiptText(appSettings.slogan, width);
    text += wrapReceiptText(appSettings.address, width);
    text += "Telp: " + appSettings.phone + "\n";
    text += LEFT + dline;

    text += formatReceiptLine("No. Trx", trx.id, width);
    text += formatReceiptLine("Waktu", `${trx.date} ${trx.time}`, width);
    text += formatReceiptLine("Kasir", trx.cashier || appSettings.cashierName || "Joee", width);
    text += formatReceiptLine("Pelanggan", trx.customer, width);
    text += formatReceiptLine("Tipe", trx.type, width);
    text += line;

    (trx.items || []).forEach(item => {
        text += BOLD_ON + item.name + BOLD_OFF + "\n";
        text += formatReceiptLine(`  ${item.qty} x ${rp(item.price)}`, rp(item.price * item.qty), width);
    });

    text += line;
    text += formatReceiptLine("Subtotal", rp(trx.subtotal ?? trx.total), width);
    text += formatReceiptLine(`Pajak (${appSettings.taxRate}%)`, rp(trx.tax ?? 0), width);
    text += BOLD_ON + formatReceiptLine("TOTAL BAYAR", rp(trx.total), width) + BOLD_OFF;
    text += formatReceiptLine("Metode", trx.method, width);
    text += formatReceiptLine("Tunai", rp(trx.paid ?? trx.total), width);
    text += BOLD_ON + formatReceiptLine("Kembalian", rp(trx.change ?? 0), width) + BOLD_OFF;
    text += dline;

    text += CENTER + BOLD_ON + wrapReceiptText(appSettings.receiptHeader, width) + BOLD_OFF;
    text += wrapReceiptText(appSettings.receiptFooter, width) + "\n\n\n";
    text += CUT;

    return text.replace(/[^\x00-\x7F]/g, "");
};

const printReceiptBluetooth = async (trx) => {
    if (!trx) return;
    try {
        const char = await connectBluetoothPrinter();
        const rawPayload = buildEscPosReceipt(trx);
        const encoder = new TextEncoder();
        const data = encoder.encode(rawPayload);

        const chunkSize = 100;
        for (let i = 0; i < data.length; i += chunkSize) {
            const chunk = data.slice(i, i + chunkSize);
            if (char.properties.writeWithoutResponse) {
                await char.writeValueWithoutResponse(chunk);
            } else {
                await char.writeValue(chunk);
            }
            await new Promise(r => setTimeout(r, 25));
        }

        showWebAlert("Struk berhasil dicetak ke printer Bluetooth!", "Cetak Berhasil", "success");
    } catch (err) {
        showWebAlert("Gagal cetak Bluetooth: " + err.message, "Printer Bluetooth", "error");
    }
};

// ==========================================================================
// CUSTOM POP-UP NOTIFIKASI & KONFIRMASI DI DALAM WEB
// ==========================================================================
const ensureWebAlertModal = () => {
    let modal = document.getElementById("webAlertModal");
    if (!modal) {
        modal = document.createElement("div");
        modal.className = "modal-overlay";
        modal.id = "webAlertModal";
        modal.innerHTML = `
            <div class="modal-card web-alert-card">
                <div class="web-alert-icon" id="webAlertIcon">
                    <i class="fa-solid fa-circle-check"></i>
                </div>
                <h3 id="webAlertTitle">Berhasil</h3>
                <p id="webAlertMessage">Pesan notifikasi</p>
                <div class="web-alert-actions" id="webAlertActions">
                    <button type="button" class="btn-secondary" id="btnWebAlertCancel" style="display: none;">Batal</button>
                    <button type="button" class="btn-confirm" id="btnWebAlertOk" style="margin-top: 0;">OK</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    }
    return modal;
};

const showWebAlert = (message, title = "Informasi", type = "info") => {
    const modal = ensureWebAlertModal();
    const iconEl = document.getElementById("webAlertIcon");
    const titleEl = document.getElementById("webAlertTitle");
    const msgEl = document.getElementById("webAlertMessage");
    const btnCancel = document.getElementById("btnWebAlertCancel");
    const btnOk = document.getElementById("btnWebAlertOk");

    titleEl.textContent = title;
    msgEl.textContent = message;
    btnCancel.style.display = "none";
    btnOk.textContent = "OK";

    iconEl.className = "web-alert-icon";
    if (type === "success") {
        iconEl.classList.add("success");
        iconEl.innerHTML = `<i class="fa-solid fa-circle-check"></i>`;
    } else if (type === "error") {
        iconEl.classList.add("error");
        iconEl.innerHTML = `<i class="fa-solid fa-circle-exclamation"></i>`;
    } else {
        iconEl.innerHTML = `<i class="fa-solid fa-circle-info"></i>`;
    }

    modal.classList.add("active");
    btnOk.onclick = () => modal.classList.remove("active");
    if (type === "success") playSound("success");
    else if (type === "error") playSound("error");
};

const showWebConfirm = (message, title = "Konfirmasi", onConfirm) => {
    const modal = ensureWebAlertModal();
    const iconEl = document.getElementById("webAlertIcon");
    const titleEl = document.getElementById("webAlertTitle");
    const msgEl = document.getElementById("webAlertMessage");
    const btnCancel = document.getElementById("btnWebAlertCancel");
    const btnOk = document.getElementById("btnWebAlertOk");

    titleEl.textContent = title;
    msgEl.textContent = message;
    btnCancel.style.display = "inline-block";
    btnOk.textContent = "Ya, Lanjutkan";

    iconEl.className = "web-alert-icon error";
    iconEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i>`;

    modal.classList.add("active");

    btnCancel.onclick = () => modal.classList.remove("active");
    btnOk.onclick = () => {
        modal.classList.remove("active");
        if (typeof onConfirm === "function") onConfirm();
    };
};

// ==========================================================================
// NOTIFIKASI BANNER & SUARA DI DALAM WEBSITE
// ==========================================================================
const showWebToast = (message, title = "Notifikasi", type = "success", sound = null) => {
    let container = document.getElementById("webToastContainer");
    if (!container) {
        container = document.createElement("div");
        container.id = "webToastContainer";
        container.style.cssText = "position:fixed; top:18px; right:18px; z-index:2000; display:flex; flex-direction:column; gap:10px; max-width:340px; width:calc(100% - 36px);";
        document.body.appendChild(container);
    }

    const bg = type === "success" ? "#4A7C59" : (type === "error" ? "#C04A4A" : "#4A2E2B");
    const icon = type === "success" ? "fa-circle-check" : (type === "error" ? "fa-circle-exclamation" : "fa-bell");

    const toast = document.createElement("div");
    toast.style.cssText = `background:${bg}; color:#fff; padding:13px 15px; border-radius:12px; box-shadow:0 8px 22px rgba(0,0,0,0.2); display:flex; align-items:flex-start; gap:10px; animation:popIn 0.2s ease-out;`;
    toast.innerHTML = `
        <i class="fa-solid ${icon}" style="font-size:1.15rem; margin-top:2px;"></i>
        <div style="flex:1; line-height:1.35;">
            <strong style="display:block; font-size:0.84rem;">${title}</strong>
            <span style="font-size:0.78rem; opacity:0.95;">${message}</span>
        </div>
    `;
    container.appendChild(toast);

    playSound(sound || (type === "error" ? "error" : (type === "success" ? "success" : "order")));

    setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transition = "opacity 0.25s ease";
        setTimeout(() => toast.remove(), 260);
    }, 3800);
};

const renderSidebarCopyright = () => {
    const sidebar = document.getElementById("sidebar");
    if (!sidebar || document.getElementById("sidebarCopyright")) return;
    const footer = document.createElement("div");
    footer.className = "sidebar-copyright";
    footer.id = "sidebarCopyright";
    footer.innerHTML = `
        <strong>© Copyright 2026 by Raihan & Kelompok 3 05SISP002.</strong>
        <small>Teknologi & Media Digital</small>
    `;
    sidebar.appendChild(footer);
};

// ==========================================================================
// MANAJEMEN KATALOG PRODUK & VARIAN CUSTOM (FIREBASE: sweet_memories/catalog)
// ==========================================================================
const compressProductImageFile = (file) => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const maxDim = 400;
                let width = img.width;
                let height = img.height;

                if (width > height && width > maxDim) {
                    height = Math.round((height * maxDim) / width);
                    width = maxDim;
                } else if (height > maxDim) {
                    width = Math.round((width * maxDim) / height);
                    height = maxDim;
                }

                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, width, height);

                const compressedDataUrl = canvas.toDataURL("image/jpeg", 0.82);
                resolve(compressedDataUrl);
            };
            img.onerror = () => reject(new Error("Gagal memproses file gambar."));
            img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error("Gagal membaca file foto."));
        reader.readAsDataURL(file);
    });
};

const normalizeCatalogData = (rawCatalog) => {
    if (rawCatalog && Array.isArray(rawCatalog.menuItems) && rawCatalog.menuItems.length > 0) {
        menuItems = rawCatalog.menuItems;
    }
    if (rawCatalog && rawCatalog.customProductVariants && typeof rawCatalog.customProductVariants === "object") {
        customProductVariants = rawCatalog.customProductVariants;
        Object.keys(customProductVariants).forEach(key => {
            const cfg = customProductVariants[key];
            if (cfg && cfg.singleSelectOnly && Array.isArray(cfg.options)) {
                cfg.categories = {
                    [cfg.categoryLabel || "Pilihan Varian"]: cfg.options.map(optName => ({
                        name: optName,
                        price: Number(cfg.fixedPrice || 0)
                    }))
                };
                delete cfg.singleSelectOnly;
            }
        });
    }
};

const persistCatalog = () => {
    const payload = { menuItems, customProductVariants };
    localStorage.setItem("sweet_memories_catalog", JSON.stringify(payload));
    if (isAdmin && db) {
        db.ref("sweet_memories/catalog").set(payload);
    }
};

const renderAdminCatalogTable = () => {
    const tbody = document.getElementById("adminCatalogTableBody");
    if (!tbody) return;
    tbody.innerHTML = "";
    renderStockManager();

    if (menuItems.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center">Belum ada produk di katalog.</td></tr>`;
        return;
    }

    const catLabels = { makanan: "Makanan", minuman: "Minuman", aksesoris: "Aksesoris" };

    menuItems.forEach(item => {
        const tr = document.createElement("tr");
        const stockInfoHTML = hasTrackedStock(item)
            ? `<div style="font-size:0.7rem; font-weight:600; color:${isSoldOut(item) ? "var(--danger-color)" : "var(--text-secondary)"};">${isSoldOut(item) ? "Stok habis" : "Stok: " + item.stock}</div>`
            : `<div style="font-size:0.7rem; color:var(--text-secondary);">Stok: tanpa batas</div>`;
        const badgeType = item.isCustom
            ? `<span class="pending-badge-type" style="background: rgba(74, 124, 89, 0.15); color: var(--success-color);">Custom Varian</span>`
            : `<span class="pending-badge-type">Reguler</span>`;

        tr.innerHTML = `
            <td>
                <div style="display:flex; align-items:center; gap:8px;">
                    <img src="${item.img}" alt="${item.name}" style="width:32px; height:32px; border-radius:6px; object-fit:cover;" onerror="this.src='pict/logo/LOGO.png'">
                    <div><strong>${item.name}</strong>${stockInfoHTML}</div>
                </div>
            </td>
            <td>${catLabels[item.category] || item.category}</td>
            <td>${badgeType}</td>
            <td>${formatRupiah(item.price)}</td>
            <td>
                <div class="btn-action-group">
                    <button type="button" class="btn-print-trx" onclick="openProductEditorModal(${item.id})">
                        <i class="fa-solid fa-pen-to-square"></i> Edit
                    </button>
                    <button type="button" class="btn-delete-trx" onclick="deleteCatalogProduct(${item.id})">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
};

const appendVariantRowHTML = (name = "", price = "", categoryName = "Pilihan Varian") => {
    const container = document.getElementById("variantRowsContainer");
    if (!container) return;

    const row = document.createElement("div");
    row.className = "variant-editor-row";
    row.style.cssText = "display: grid; grid-template-columns: 1fr 1.2fr 0.9fr auto; gap: 6px; align-items: center;";
    row.innerHTML = `
        <input type="text" class="input-meta var-cat-input" placeholder="Grup (Klasik)" value="${categoryName}" style="padding: 7px 8px; font-size: 0.76rem;">
        <input type="text" class="input-meta var-name-input" placeholder="Nama Rasa/Jenis" value="${name}" style="padding: 7px 8px; font-size: 0.76rem;">
        <input type="number" class="input-meta var-price-input" placeholder="Harga (Rp)" value="${price}" min="0" style="padding: 7px 8px; font-size: 0.76rem;">
        <button type="button" class="btn-delete-trx" onclick="this.parentElement.remove()" title="Hapus Varian">
            <i class="fa-solid fa-xmark"></i>
        </button>
    `;
    container.appendChild(row);
};

window.openProductEditorModal = (productId = null) => {
    if (!isAdmin) return;
    const modal = document.getElementById("productEditorModal");
    const titleEl = document.getElementById("productEditorTitle");
    const idEl = document.getElementById("editProductId");
    const nameEl = document.getElementById("editProductName");
    const catEl = document.getElementById("editProductCategory");
    const priceEl = document.getElementById("editProductPrice");
    const typeEl = document.getElementById("editProductType");
    const imgEl = document.getElementById("editProductImg");
    const imgPreview = document.getElementById("editProductImgPreview");
    const imgFileInput = document.getElementById("editProductImgFile");
    const imgStatus = document.getElementById("editProductImgStatus");
    const varBox = document.getElementById("customVariantEditorBox");
    const varCatLabelEl = document.getElementById("editVariantCategoryLabel");
    const varContainer = document.getElementById("variantRowsContainer");

    if (!modal) return;
    varContainer.innerHTML = "";
    if (imgFileInput) imgFileInput.value = "";
    const stockEl = document.getElementById("editProductStock");

    if (productId !== null) {
        const product = menuItems.find(p => Number(p.id) === Number(productId));
        if (!product) return;

        titleEl.innerHTML = `<i class="fa-solid fa-pen-to-square"></i> Edit Produk & Varian`;
        idEl.value = product.id;
        nameEl.value = product.name;
        catEl.value = product.category || "makanan";
        priceEl.value = product.price || 0;
        if (stockEl) stockEl.value = hasTrackedStock(product) ? product.stock : "";
        typeEl.value = product.isCustom ? "custom" : "regular";
        imgEl.value = product.img || "pict/logo/LOGO.png";
        if (imgPreview) imgPreview.src = product.img || "pict/logo/LOGO.png";
        if (imgStatus) imgStatus.textContent = "Pilih file baru jika ingin mengganti foto produk.";

        if (product.isCustom && product.customKey && customProductVariants[product.customKey]) {
            varBox.style.display = "block";
            const cfg = customProductVariants[product.customKey];
            varCatLabelEl.value = cfg.categoryLabel || "Kategori Varian";

            if (cfg.singleSelectOnly && Array.isArray(cfg.options)) {
                cfg.options.forEach(optName => appendVariantRowHTML(optName, cfg.fixedPrice || product.price, "Pilihan Varian"));
            } else if (cfg.categories) {
                Object.entries(cfg.categories).forEach(([catName, opts]) => {
                    (opts || []).forEach(opt => appendVariantRowHTML(opt.name, opt.price, catName));
                });
            }
        } else {
            varBox.style.display = product.isCustom ? "block" : "none";
            varCatLabelEl.value = "Pilihan Varian";
            appendVariantRowHTML("", product.price || "", "Pilihan Varian");
        }
    } else {
        titleEl.innerHTML = `<i class="fa-solid fa-plus-circle"></i> Tambah Produk Baru`;
        idEl.value = "";
        nameEl.value = "";
        catEl.value = "makanan";
        priceEl.value = "";
        if (stockEl) stockEl.value = "";
        typeEl.value = "regular";
        imgEl.value = "pict/logo/LOGO.png";
        if (imgPreview) imgPreview.src = "pict/logo/LOGO.png";
        if (imgStatus) imgStatus.textContent = "Pilih foto JPG/PNG/WEBP (otomatis dikompresi agar ringan).";
        varBox.style.display = "none";
        varCatLabelEl.value = "Pilihan Varian";
        appendVariantRowHTML("", "", "Pilihan Varian");
    }

    modal.classList.add("active");
};

window.deleteCatalogProduct = (productId) => {
    if (!isAdmin) return;
    const target = menuItems.find(p => Number(p.id) === Number(productId));
    if (!target) return;

    showWebConfirm(`Hapus produk "${target.name}" dari daftar menu?`, "Hapus Produk", () => {
        if (target.isCustom && target.customKey) {
            delete customProductVariants[target.customKey];
        }
        menuItems = menuItems.filter(p => Number(p.id) !== Number(productId));
        persistCatalog();
        renderMenu();
        renderAdminCatalogTable();
        showWebAlert("Produk berhasil dihapus dari katalog.", "Produk Dihapus", "success");
    });
};

// ==========================================================================
// GENERATE GAMBAR BUKTI STATUS PENDING (PNG) UNTUK PEMBELI
// ==========================================================================
window.downloadPendingStatusImage = (pendingId, format = "png") => {
    const order = pendingOrders.find(p => pendingKey(p) === pendingId);
    if (!order) {
        showWebAlert("Data pesanan pending tidak ditemukan.", "Gagal Mengunduh", "error");
        return;
    }

    const items = Array.isArray(order.items) ? order.items : [];
    const width = 620;
    const baseHeight = 470;
    const extraHeight = Math.max(0, items.length - 1) * 34;
    const height = baseHeight + extraHeight;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#FAF6F1";
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = "#FFFFFF";
    ctx.strokeStyle = "#E6D9CE";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(24, 24, width - 48, height - 48, 18);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#4A2E2B";
    ctx.beginPath();
    ctx.roundRect(24, 24, width - 48, 92, [18, 18, 0, 0]);
    ctx.fill();

    ctx.fillStyle = "#FFF9F2";
    ctx.font = "bold 23px Poppins, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText((appSettings.storeName || "SWEET MEMORIES").toUpperCase(), width / 2, 64);

    ctx.font = "13px Poppins, Arial, sans-serif";
    ctx.fillStyle = "#F4EAE1";
    ctx.fillText("BUKTI ANTREAN PESANAN PEMBELI", width / 2, 90);

    ctx.fillStyle = "#FFF3CD";
    ctx.strokeStyle = "#E0A800";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(48, 132, width - 96, 46, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#856404";
    ctx.font = "bold 14px Poppins, Arial, sans-serif";
    ctx.fillText("STATUS: PENDING - MENUNGGU DICEK & KONFIRMASI ADMIN", width / 2, 160);

    ctx.textAlign = "left";
    ctx.fillStyle = "#2D1916";
    ctx.font = "bold 14px Poppins, Arial, sans-serif";
    let y = 208;

    const drawMetaRow = (label, value) => {
        ctx.fillStyle = "#7D645E";
        ctx.font = "13px Poppins, Arial, sans-serif";
        ctx.fillText(label, 52, y);
        ctx.fillStyle = "#2D1916";
        ctx.font = "bold 13px Poppins, Arial, sans-serif";
        ctx.textAlign = "right";
        ctx.fillText(String(value), width - 52, y);
        ctx.textAlign = "left";
        y += 24;
    };

    drawMetaRow("ID Pesanan:", order.id);
    drawMetaRow("Nama Pelanggan:", order.customer);
    drawMetaRow("Kategori Pembeli:", order.type);
    drawMetaRow("Waktu Pemesanan:", `${order.time} WIB`);

    ctx.strokeStyle = "#E6D9CE";
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(52, y);
    ctx.lineTo(width - 52, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 24;

    ctx.fillStyle = "#4A2E2B";
    ctx.font = "bold 14px Poppins, Arial, sans-serif";
    ctx.fillText("Rincian Pesanan:", 52, y);
    y += 24;

    items.forEach(item => {
        ctx.fillStyle = "#2D1916";
        ctx.font = "13px Poppins, Arial, sans-serif";
        ctx.fillText(`${item.qty}x ${item.name}`, 52, y);
        ctx.textAlign = "right";
        ctx.font = "bold 13px Poppins, Arial, sans-serif";
        ctx.fillText(formatRupiah(item.price * item.qty), width - 52, y);
        ctx.textAlign = "left";
        y += 26;
    });

    ctx.strokeStyle = "#4A2E2B";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(52, y);
    ctx.lineTo(width - 52, y);
    ctx.stroke();
    y += 28;

    ctx.fillStyle = "#4A2E2B";
    ctx.font = "bold 17px Poppins, Arial, sans-serif";
    ctx.fillText("TOTAL TAGIHAN", 52, y);
    ctx.textAlign = "right";
    ctx.fillText(formatRupiah(order.total), width - 52, y);

    y += 34;
    ctx.textAlign = "center";
    ctx.fillStyle = "#7D645E";
    ctx.font = "12px Poppins, Arial, sans-serif";
    ctx.fillText("Simpan gambar ini & tunjukkan/kirim ke Admin via WhatsApp untuk diproses.", width / 2, y);

    const mimeType = format === "jpg" ? "image/jpeg" : "image/png";
    const ext = format === "jpg" ? "jpg" : "png";
    const dataUrl = canvas.toDataURL(mimeType, 0.95);

    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `Pesanan_Pending_${order.id}_${order.customer.replace(/\s+/g, "_")}.${ext}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
};

window.confirmPendingViaWhatsApp = (pendingId) => {
    const order = pendingOrders.find(p => pendingKey(p) === pendingId);
    if (!order) return;

    let rawPhone = String(appSettings.phone || "085319558384").replace(/[^\d]/g, "");
    if (rawPhone.startsWith("0")) {
        rawPhone = "62" + rawPhone.slice(1);
    }

    const itemsText = (order.items || [])
        .map(i => `- ${i.qty}x ${i.name} (${formatRupiah(i.price * i.qty)})`)
        .join("\n");

    const message = [
        `Halo Admin *${appSettings.storeName || "Sweet Memories"}*, saya ingin konfirmasi pesanan saya yang masih *PENDING*:`,
        ``,
        `*ID Pesanan:* ${order.id}`,
        `*Nama Pelanggan:* ${order.customer}`,
        `*Tipe:* ${order.type}`,
        `*Waktu:* ${order.time} WIB`,
        ``,
        `*Rincian Pesanan:*`,
        itemsText,
        ``,
        `*Total Tagihan:* ${formatRupiah(order.total)}`,
        `*Status:* Menunggu pengecekan & konfirmasi Admin`,
        ``,
        `Mohon dicek ya Admin, terima kasih!`
    ].join("\n");

    const waUrl = `https://wa.me/${rawPhone}?text=${encodeURIComponent(message)}`;
    window.open(waUrl, "_blank");
};

// ==========================================================================
// KONTROL AKSES ADMIN & TAMPILAN KASIR
// ==========================================================================
const updateAdminUI = () => {
    const btnAuth = document.getElementById("btnAdminAuth");
    const cashierInfo = document.querySelector(".cashier-info");
    const headerCashierEl = document.getElementById("headerCashierName");

    if (btnAuth) {
        if (isAdmin) {
            btnAuth.innerHTML = `<i class="fa-solid fa-lock-open"></i> Admin Aktif (Logout)`;
            btnAuth.style.background = "var(--success-color)";
            btnAuth.style.color = "#fff";
        } else {
            btnAuth.innerHTML = `<i class="fa-solid fa-lock"></i> Mode Tamu (Login)`;
            btnAuth.style.background = "";
            btnAuth.style.color = "";
        }
    }

    if (cashierInfo) {
        cashierInfo.style.display = isAdmin ? "flex" : "none";
    }
    if (headerCashierEl && isAdmin) {
        headerCashierEl.textContent = `Kasir: ${appSettings.cashierName || "Joee"}`;
    }

    const restrictedNavs = [
        '.nav-link[data-page="history-page"]',
        '.nav-link[data-page="report-page"]',
        '.nav-link[data-page="settings-page"]'
    ];
    restrictedNavs.forEach(selector => {
        const navEl = document.querySelector(selector);
        if (navEl) navEl.style.display = isAdmin ? "" : "none";
    });

    const reportPage = document.getElementById("report-page");
    const settingsPage = document.getElementById("settings-page");
    const historyPage = document.getElementById("history-page");
    if (!isAdmin && ((reportPage && reportPage.classList.contains("active")) || (settingsPage && settingsPage.classList.contains("active")) || (historyPage && historyPage.classList.contains("active")))) {
        switchToPage("menu-page");
    }

    const cartSection = document.getElementById("cartSection");
    if (cartSection) cartSection.style.display = "";

    const mobileCartToggle = document.getElementById("mobileCartToggle");
    if (mobileCartToggle) mobileCartToggle.style.display = "";

    const btnHoldOrder = document.getElementById("btnHoldOrder");
    const btnCheckout = document.getElementById("btnCheckout");
    const actionsRow = document.querySelector(".cart-actions-row");

    if (isAdmin) {
        if (actionsRow) actionsRow.style.gridTemplateColumns = "auto 1fr";
        if (btnHoldOrder) btnHoldOrder.style.display = "";
        if (btnCheckout) {
            btnCheckout.innerHTML = `Bayar Sekarang <i class="fa-solid fa-arrow-right"></i>`;
        }
    } else {
        if (actionsRow) actionsRow.style.gridTemplateColumns = "1fr";
        if (btnHoldOrder) btnHoldOrder.style.display = "none";
        if (btnCheckout) {
            btnCheckout.innerHTML = `<i class="fa-solid fa-paper-plane"></i> Pesan (Masuk Pending)`;
        }
    }

    const adminOnlySelectors = [
        "#btnSaveSettings",
        "#btnClearHistory",
        ".btn-delete-trx",
        ".btn-resume-pending"
    ];

    adminOnlySelectors.forEach(selector => {
        document.querySelectorAll(selector).forEach(el => {
            el.style.display = isAdmin ? "" : "none";
        });
    });

    document.querySelectorAll("#settings-page input").forEach(input => {
        input.disabled = !isAdmin;
    });
};

// ==========================================================================
// SINKRONISASI LOKAL + CLOUD FIREBASE
// ==========================================================================
const persistTransactions = () => {
    if (!isAdmin) return;
    localStorage.setItem("sweet_memories_transactions", JSON.stringify(transactions));
    if (db) db.ref("sweet_memories/transactions").set(transactions);
    publishBestSellers();
};

// Path pesanan pending yang terakhir terbaca dari cloud (khusus Admin), dipakai untuk menghapus per-item
let knownCloudPendingPaths = new Set();

const persistPending = () => {
    localStorage.setItem("sweet_memories_pending", JSON.stringify(pendingOrders));
    if (db && isAdmin) {
        const currentPaths = new Set(pendingOrders.map(o => o._path).filter(Boolean));
        const removals = {};
        knownCloudPendingPaths.forEach(p => {
            if (!currentPaths.has(p)) removals[p] = null;
        });
        if (Object.keys(removals).length > 0) {
            db.ref("sweet_memories/pendingOrders").update(removals);
        }
    }
};

const isPendingOrderObject = (v) => !!v && typeof v === "object" && (Array.isArray(v.items) || typeof v.customer === "string");

// Ratakan data cloud: {deviceId: {orderId: order}} (baru) atau {pushKey: order} / array (lama)
const flattenPendingSnapshot = (cloud) => {
    const out = [];
    if (!cloud || typeof cloud !== "object") return out;
    const entries = Array.isArray(cloud) ? cloud.map((v, i) => [String(i), v]) : Object.entries(cloud);
    entries.forEach(([k, v]) => {
        if (!v || typeof v !== "object") return;
        if (isPendingOrderObject(v)) {
            out.push({ ...v, _path: k });
        } else {
            Object.entries(v).forEach(([k2, o]) => {
                if (isPendingOrderObject(o)) out.push({ ...o, _path: `${k}/${k2}` });
            });
        }
    });
    return out.sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
};

// Listener pesanan pending sesuai peran: Admin = semua pesanan, Tamu = hanya pesanan perangkat ini
let pendingListener = { ref: null, handler: null, mode: null };

const attachPendingListener = () => {
    if (!db) return;
    const mode = isAdmin ? "admin" : "guest";
    if (pendingListener.mode === mode) return;

    if (pendingListener.ref) pendingListener.ref.off("value", pendingListener.handler);
    pendingListener.mode = mode;
    knownCloudPendingPaths = new Set();

    if (!isAdmin) {
        // Buang cache pesanan milik perangkat lain (misal sisa sesi Admin di perangkat yang sama)
        const myId = getDeviceId();
        pendingOrders = pendingOrders.filter(o => o.deviceId === myId);
        localStorage.setItem("sweet_memories_pending", JSON.stringify(pendingOrders));
        updatePendingUI();
    }

    let isFirstLoad = true;
    const path = isAdmin ? "sweet_memories/pendingOrders" : `sweet_memories/pendingOrders/${getDeviceId()}`;
    pendingListener.ref = db.ref(path);
    pendingListener.handler = (snapshot) => {
        const newList = flattenPendingSnapshot(snapshot.val());
        if (isAdmin) knownCloudPendingPaths = new Set(newList.map(o => o._path));

        if (!isFirstLoad && isAdmin && newList.length > pendingOrders.length) {
            const latest = newList[newList.length - 1];
            showWebToast(
                `Pesanan baru dari ${latest.customer || "Pelanggan"} (${formatRupiah(latest.total)}) masuk ke antrean!`,
                "Pesanan Baru Masuk",
                "info"
            );
        }
        isFirstLoad = false;
        pendingOrders = newList;
        localStorage.setItem("sweet_memories_pending", JSON.stringify(pendingOrders));
        updatePendingUI();
    };
    pendingListener.ref.on("value", pendingListener.handler, (err) => console.warn("Pending listener:", err && err.message));
};

// Listener riwayat transaksi: HANYA Admin
let transactionsListener = { ref: null, handler: null };

const attachTransactionsListener = () => {
    if (!db) return;
    if (!isAdmin) {
        if (transactionsListener.ref) {
            transactionsListener.ref.off("value", transactionsListener.handler);
            transactionsListener.ref = null;
        }
        if (transactions.length > 0) {
            transactions = [];
            try { localStorage.removeItem("sweet_memories_transactions"); } catch (e) {}
        }
        return;
    }
    if (transactionsListener.ref) return;

    transactionsListener.ref = db.ref("sweet_memories/transactions");
    transactionsListener.handler = (snapshot) => {
        const cloudData = snapshot.val();
        transactions = cloudData ? (Array.isArray(cloudData) ? cloudData : Object.values(cloudData)) : [];
        localStorage.setItem("sweet_memories_transactions", JSON.stringify(transactions));
        syncAllViews();
        publishBestSellers();
    };
    transactionsListener.ref.on("value", transactionsListener.handler, (err) => console.warn("Transactions listener:", err && err.message));
};

const applyRoleListeners = () => {
    attachPendingListener();
    attachTransactionsListener();
};

const initRealtimeCloudSync = () => {
    if (!db) return;

    db.ref("sweet_memories/queueCounter").on("value", (snap) => {
        if (!snap.exists()) return;
        setQueueCounterLocal(Number(snap.val()) || 0);
    }, () => {});

    db.ref(".info/connected").on("value", (snap) => {
        const statusEl = document.getElementById("syncStatusText");
        if (!statusEl) return;
        if (snap.val() === true) {
            statusEl.innerHTML = `<i class="fa-solid fa-circle"></i> Cloud Sync`;
            statusEl.style.color = "var(--success-color)";
        } else {
            statusEl.innerHTML = `<i class="fa-solid fa-circle"></i> Lokal`;
            statusEl.style.color = "var(--text-secondary)";
        }
    });

    db.ref("sweet_memories/bestSellers").on("value", (snap) => {
        const v = snap.val();
        publishedBestSellerIds = new Set(v ? Object.values(v).map(Number) : []);
        renderMenu();
    }, () => {});

    applyRoleListeners();

    db.ref("sweet_memories/catalog").on("value", (snapshot) => {
        const cloudCatalog = snapshot.val();
        if (cloudCatalog) {
            normalizeCatalogData(cloudCatalog);
            localStorage.setItem("sweet_memories_catalog", JSON.stringify({ menuItems, customProductVariants }));
            renderMenu();
            renderAdminCatalogTable();
        }
    });

    db.ref("sweet_memories/settings").on("value", (snapshot) => {
        const cloudSettings = snapshot.val();
        if (cloudSettings) {
            appSettings = { ...appSettings, ...cloudSettings };
            if (!appSettings.cashierName || appSettings.cashierName === "Admin" || appSettings.cashierName === "Kasir 1") {
                appSettings.cashierName = "Joee";
                if (isAdmin && db) {
                    db.ref("sweet_memories/settings/cashierName").set("Joee");
                }
            }
            localStorage.setItem("sweet_memories_settings", JSON.stringify(appSettings));
            applySettingsToForm();
            updateCartUI();
        }
    });
};

const applySettingsToForm = () => {
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    setVal("cfgStoreName", appSettings.storeName);
    setVal("cfgCashierName", appSettings.cashierName || "Joee");
    setVal("cfgSlogan", appSettings.slogan);
    setVal("cfgAddress", appSettings.address);
    setVal("cfgPhone", appSettings.phone);
    setVal("cfgTaxRate", appSettings.taxRate);
    setVal("cfgServiceFee", appSettings.serviceFee);
    setVal("cfgReceiptHeader", appSettings.receiptHeader);
    setVal("cfgReceiptFooter", appSettings.receiptFooter);

    const headerCashierEl = document.getElementById("headerCashierName");
    if (headerCashierEl) {
        headerCashierEl.textContent = `Kasir: ${appSettings.cashierName || "Joee"}`;
    }

    const autoPrintEl = document.getElementById("cfgAutoPrint");
    if (autoPrintEl) autoPrintEl.checked = appSettings.autoPrint;

    const taxLabel = document.getElementById("taxLabel");
    if (taxLabel) taxLabel.textContent = `Pajak (${appSettings.taxRate}%)`;

    syncEnhancementControls();
};

const loadSettings = () => {
    try {
        const savedCatalog = localStorage.getItem("sweet_memories_catalog");
        if (savedCatalog) {
            normalizeCatalogData(JSON.parse(savedCatalog));
        }
    } catch (e) {}

    try {
        const savedConfig = localStorage.getItem("sweet_memories_settings");
        if (savedConfig) {
            appSettings = { ...appSettings, ...JSON.parse(savedConfig) };
            if (!appSettings.cashierName || appSettings.cashierName === "Admin" || appSettings.cashierName === "Kasir 1") {
                appSettings.cashierName = "Joee";
            }
        }
    } catch (e) {}

    try {
        const savedHistory = localStorage.getItem("sweet_memories_transactions");
        if (savedHistory) transactions = JSON.parse(savedHistory) || [];
    } catch (e) { transactions = []; }

    try {
        const savedPending = localStorage.getItem("sweet_memories_pending");
        if (savedPending) pendingOrders = JSON.parse(savedPending) || [];
    } catch (e) { pendingOrders = []; }

    applySettingsToForm();
    renderAdminCatalogTable();
    syncAllViews();
};

const syncAllViews = () => {
    applyEventClosedState();
    renderMenu();
    updateHistoryTable();
    updateReportSummary();
    updatePendingUI();
    updateAdminUI();
};

const startRealtimeClock = () => {
    const dateDisplay = document.getElementById("dateDisplay");
    if (!dateDisplay) return;
    const updateClock = () => {
        const now = new Date();
        const dateStr = now.toLocaleDateString('id-ID', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' });
        const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        dateDisplay.textContent = `${dateStr} - ${timeStr} WIB`;
    };
    updateClock();
    setInterval(updateClock, 1000);
};

// ==========================================================================
// RENDER MENU & PRODUK
// ==========================================================================
const renderMenu = () => {
    const menuGrid = document.getElementById("menuGrid");
    if (!menuGrid) return;
    menuGrid.innerHTML = "";

    const filteredMenu = menuItems.filter(item => {
        const matchesCategory = activeCategory === "all" || item.category === activeCategory;
        const matchesSearch = item.name.toLowerCase().includes(searchQuery.toLowerCase());
        return matchesCategory && matchesSearch;
    });

    if (filteredMenu.length === 0) {
        menuGrid.innerHTML = `<p class="text-center" style="grid-column: 1/-1; margin-top: 40px;">Menu tidak ditemukan</p>`;
        return;
    }

    const bestSellerIds = computeBestSellerIds();

    filteredMenu.forEach(item => {
        const config = item.isCustom ? customProductVariants[item.customKey] : null;
        const isFixedPriceCustom = config && config.singleSelectOnly;
        const priceLabel = (item.isCustom && !isFixedPriceCustom)
            ? `Mulai ${formatRupiah(item.price)}`
            : formatRupiah(item.price);

        const tracked = hasTrackedStock(item);
        const stockNum = tracked ? Number(item.stock) : null;
        const soldOut = isSoldOut(item);
        const isBest = !soldOut && bestSellerIds.has(Number(item.id));
        const isLow = tracked && !soldOut && stockNum <= LOW_STOCK_THRESHOLD;

        const badges = [];
        if (soldOut) badges.push(`<span class="menu-badge soldout"><i class="fa-solid fa-ban"></i> Habis</span>`);
        if (isBest) badges.push(`<span class="menu-badge best"><i class="fa-solid fa-fire"></i> Terlaris</span>`);
        if (isLow) badges.push(`<span class="menu-badge low">Sisa ${stockNum}</span>`);
        const badgesHTML = badges.length ? `<div class="menu-badges">${badges.join("")}</div>` : "";
        const stockChipHTML = (tracked && !soldOut && !isLow && isAdmin) ? `<span class="menu-stock-chip">Stok ${stockNum}</span>` : "";
        const veilHTML = soldOut ? `<div class="menu-soldout-veil"></div>` : "";

        const card = document.createElement("div");
        card.className = "menu-card" + (soldOut ? " sold-out" : "");
        if (soldOut) card.setAttribute("aria-disabled", "true");
        card.innerHTML = `
            ${badgesHTML}${stockChipHTML}${veilHTML}
            <img src="${item.img}" alt="${item.name}" class="menu-img" loading="lazy" onerror="this.onerror=null; this.src='pict/logo/LOGO.png';">
            <div class="menu-info">
                <h4>${item.name} ${item.isCustom ? '<small style="color:var(--accent-light);">(Custom)</small>' : ''}</h4>
                <div class="menu-price">${priceLabel}</div>
            </div>
        `;
        card.addEventListener("click", () => handleProductClick(item));
        menuGrid.appendChild(card);
    });
};

const handleProductClick = (product) => {
    if (isSoldOut(product)) {
        notifyStockLimit(product.id);
        return;
    }
    if (product.isCustom) {
        selectedCustomProduct = product;
        const config = customProductVariants[product.customKey];
        if (!config) return;

        const titleEl = document.getElementById("customModalTitle");
        const catLabelEl = document.getElementById("customCategoryLabel");
        const optGroupEl = document.getElementById("customOptionGroup");
        const optLabelEl = document.getElementById("customOptionLabel");
        const typeSel = document.getElementById("beadVariantType");

        if (titleEl) titleEl.innerHTML = `<i class="fa-solid ${config.icon || 'fa-tags'}"></i> ${config.modalTitle || ('Pilih Varian ' + product.name)}`;
        if (catLabelEl) catLabelEl.textContent = config.categoryLabel || "Kategori Varian";

        if (config.singleSelectOnly) {
            if (optGroupEl) optGroupEl.style.display = "none";
            if (typeSel) {
                typeSel.innerHTML = "";
                (config.options || []).forEach(optName => {
                    const opt = document.createElement("option");
                    opt.value = optName;
                    opt.textContent = optName;
                    typeSel.appendChild(opt);
                });
            }
        } else {
            if (optGroupEl) optGroupEl.style.display = "flex";
            if (optLabelEl) optLabelEl.textContent = config.optionLabel || "Varian & Harga";
            if (typeSel) {
                typeSel.innerHTML = "";
                Object.keys(config.categories || {}).forEach(catName => {
                    const opt = document.createElement("option");
                    opt.value = catName;
                    opt.textContent = catName;
                    typeSel.appendChild(opt);
                });
            }
            populateCustomVariantPrices();
        }

        const modal = document.getElementById("customBeadModal");
        if (modal) modal.classList.add("active");
    } else {
        addToCart(product);
    }
};

const populateCustomVariantPrices = () => {
    const typeSel = document.getElementById("beadVariantType");
    const priceSel = document.getElementById("beadVariantPrice");
    if (!typeSel || !priceSel || !selectedCustomProduct) return;

    const config = customProductVariants[selectedCustomProduct.customKey];
    if (!config || config.singleSelectOnly) return;

    const options = (config.categories && config.categories[typeSel.value]) || [];
    priceSel.innerHTML = "";
    options.forEach(opt => {
        const optionEl = document.createElement("option");
        optionEl.value = opt.price;
        optionEl.dataset.name = opt.name;
        optionEl.textContent = `${opt.name} - ${formatRupiah(opt.price)}`;
        priceSel.appendChild(optionEl);
    });
};

// ==========================================================================
// KERANJANG & PERHITUNGAN
// ==========================================================================
const addToCart = (product) => {
    const productId = resolveProductIdFromItem(product);
    if (productId !== null && !canAddMoreOfProduct(productId, 1)) {
        notifyStockLimit(productId);
        return;
    }

    const existingIndex = cart.findIndex(item => String(item.id) === String(product.id) || item.name === product.name);
    if (existingIndex > -1) {
        cart[existingIndex].qty += 1;
    } else {
        cart.push({ ...product, qty: 1, ...(productId !== null ? { productId } : {}) });
    }
    playSound("add");
    updateCartUI();
};

window.updateQty = (id, delta) => {
    const index = cart.findIndex(item => String(item.id) === String(id));
    if (index > -1) {
        if (delta > 0) {
            const pid = resolveProductIdFromItem(cart[index]);
            if (pid !== null && !canAddMoreOfProduct(pid, delta)) {
                notifyStockLimit(pid);
                return;
            }
        }
        cart[index].qty += delta;
        if (cart[index].qty <= 0) cart.splice(index, 1);
        playSound(delta > 0 ? "add" : "remove");
    }
    updateCartUI();
};

const updateCartUI = () => {
    const totalQty = cart.reduce((sum, item) => sum + item.qty, 0);
    const mobileCartCount = document.getElementById("mobileCartCount");
    if (mobileCartCount) mobileCartCount.textContent = totalQty;

    const cartItemsContainer = document.getElementById("cartItems");
    const subtotalEl = document.getElementById("subtotal");
    const taxEl = document.getElementById("tax");
    const grandTotalEl = document.getElementById("grandTotal");
    const btnCheckout = document.getElementById("btnCheckout");
    const btnHoldOrder = document.getElementById("btnHoldOrder");

    if (!cartItemsContainer) return;
    cartItemsContainer.innerHTML = "";

    if (cart.length === 0) {
        cartQueueNo = null;
        cartItemsContainer.innerHTML = `
            <div class="cart-empty">
                <i class="fa-solid fa-basket-shopping"></i>
                <p>Belum ada item dipilih</p>
            </div>`;
        if (subtotalEl) subtotalEl.textContent = "Rp 0";
        if (taxEl) taxEl.textContent = "Rp 0";
        if (grandTotalEl) grandTotalEl.textContent = "Rp 0";
        if (btnCheckout) btnCheckout.disabled = true;
        if (btnHoldOrder) btnHoldOrder.disabled = true;
        return;
    }

    let subtotal = 0;
    cart.forEach(item => {
        subtotal += item.price * item.qty;
        const itemEl = document.createElement("div");
        itemEl.className = "cart-item";
        itemEl.innerHTML = `
            <div class="cart-item-info">
                <h5>${item.name}</h5>
                <small>${formatRupiah(item.price * item.qty)}</small>
            </div>
            <div class="cart-item-controls">
                <button type="button" class="btn-qty" onclick="updateQty('${item.id}', -1)">-</button>
                <span>${item.qty}</span>
                <button type="button" class="btn-qty" onclick="updateQty('${item.id}', 1)">+</button>
            </div>
        `;
        cartItemsContainer.appendChild(itemEl);
    });

    const tax = subtotal * (appSettings.taxRate / 100);
    const grandTotal = subtotal + tax + appSettings.serviceFee;

    if (subtotalEl) subtotalEl.textContent = formatRupiah(subtotal);
    if (taxEl) taxEl.textContent = formatRupiah(tax);
    if (grandTotalEl) grandTotalEl.textContent = formatRupiah(grandTotal);
    if (btnCheckout) btnCheckout.disabled = false;
    if (btnHoldOrder) btnHoldOrder.disabled = false;
};

// ==========================================================================
// VALIDASI WAJIB ISI NAMA PELANGGAN
// ==========================================================================
const validateCustomerNameRequired = () => {
    const custInput = document.getElementById("customerName");
    const nameVal = custInput ? custInput.value.trim() : "";
    if (!nameVal) {
        if (custInput) {
            custInput.classList.add("input-error");
            custInput.focus();
        }
        showWebAlert(
            "Nama pelanggan wajib diisi terlebih dahulu sebelum melanjutkan pesanan!",
            "Nama Pelanggan Wajib Diisi",
            "error"
        );
        return false;
    }
    if (custInput) custInput.classList.remove("input-error");
    return true;
};

// ==========================================================================
// ANTREAN PENDING, RIWAYAT & LAPORAN
// ==========================================================================
const updatePendingUI = () => {
    const badge = document.getElementById("pendingBadge");
    if (badge) {
        badge.style.display = pendingOrders.length > 0 ? "inline-block" : "none";
        badge.textContent = pendingOrders.length;
    }

    const grid = document.getElementById("pendingOrdersGrid");
    if (!grid) return;

    if (pendingOrders.length === 0) {
        grid.innerHTML = `
            <div class="table-card text-center" style="grid-column: 1 / -1; padding: 32px;">
                <i class="fa-solid fa-mug-saucer" style="font-size: 2rem; opacity: 0.4; margin-bottom: 8px;"></i>
                <p>Tidak ada antrean pesanan pending saat ini.</p>
            </div>`;
        return;
    }

    grid.innerHTML = "";
    pendingOrders.forEach(order => {
        const itemsListHTML = (order.items || []).map(i => `
            <li><span>${i.qty}x ${i.name}</span><span>${formatRupiah(i.price * i.qty)}</span></li>
        `).join("");

        const actionSectionHTML = isAdmin
            ? `
                <div class="pending-btn-group">
                    <button type="button" class="btn-resume-pending" onclick="resumePendingOrder('${pendingKey(order)}')">
                        <i class="fa-solid fa-cart-arrow-down"></i> Lanjutkan ke Kasir
                    </button>
                    <button type="button" class="btn-delete-trx" onclick="deletePendingOrder('${pendingKey(order)}')">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            `
            : `
                <div class="guest-pending-actions">
                    <button type="button" class="btn-wa-confirm" onclick="confirmPendingViaWhatsApp('${pendingKey(order)}')">
                        <i class="fa-brands fa-whatsapp"></i> Konfirmasi ke Admin via WhatsApp
                    </button>
                    <button type="button" class="btn-download-status" style="width: 100%;" onclick="downloadPendingStatusImage('${pendingKey(order)}', 'png')">
                        <i class="fa-solid fa-image"></i> Simpan Bukti PNG
                    </button>
                </div>
            `;

        const card = document.createElement("div");
        card.className = "pending-card";
        card.innerHTML = `
            <div>
                <div class="pending-card-header">
                    <div>
                        <h4>${order.customer}</h4>
                        <small style="color: var(--text-secondary);"><i class="fa-regular fa-clock"></i> ${order.time} • ${/^\d+$/.test(String(order.id)) ? "Antrean #" + order.id : order.id}</small>
                    </div>
                    <span class="pending-badge-type">${order.type}</span>
                </div>
                ${!isAdmin ? `
                <div class="pending-status-pill">
                    <i class="fa-solid fa-clock-rotate-left"></i> Status: Pending (Menunggu Cek Admin)
                </div>` : ""}
                <ul class="pending-items-list" style="margin-top: 10px;">${itemsListHTML}</ul>
            </div>
            <div class="pending-card-footer">
                <div class="pending-total-row"><span>Total Sementara</span><span>${formatRupiah(order.total)}</span></div>
                ${actionSectionHTML}
            </div>
        `;
        grid.appendChild(card);
    });
    updateAdminUI();
};

window.resumePendingOrder = (pendingId) => {
    if (!isAdmin) return;
    const target = pendingOrders.find(p => pendingKey(p) === pendingId);
    if (!target) return;

    const proceedResume = () => {
        cart = (target.items || []).map(item => ({ ...item }));
        cartQueueNo = Number(target.queueNo) || null;
        const custInput = document.getElementById("customerName");
        if (custInput) custInput.value = (target.customer.startsWith("Antrean #") || target.customer.startsWith("Tamu #")) ? "" : target.customer;
        currentOrderType = target.type;

        document.querySelectorAll(".type-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.type === currentOrderType));
        pendingOrders = pendingOrders.filter(p => pendingKey(p) !== pendingId);
        persistPending();
        updateCartUI();
        updatePendingUI();
        switchToPage("menu-page");
    };

    if (cart.length > 0) {
        showWebConfirm("Keranjang kasir masih berisi pesanan. Ganti dengan pesanan antrean ini?", "Ganti Keranjang", proceedResume);
    } else {
        proceedResume();
    }
};

window.deletePendingOrder = (pendingId) => {
    if (!isAdmin) return;
    showWebConfirm("Hapus pesanan pending ini dari antrean?", "Hapus Antrean", () => {
        pendingOrders = pendingOrders.filter(p => pendingKey(p) !== pendingId);
        persistPending();
        updatePendingUI();
    });
};

const updateHistoryTable = () => {
    const tbody = document.getElementById("historyTableBody");
    if (!tbody) return;
    tbody.innerHTML = "";

    if (transactions.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" class="text-center">Belum ada riwayat transaksi.</td></tr>`;
        return;
    }

    transactions.forEach(trx => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td><strong>${trx.id}</strong></td>
            <td>${trx.time} (${trx.date})</td>
            <td>${trx.customer}</td>
            <td>${trx.type}</td>
            <td>${trx.method}</td>
            <td>${formatRupiah(trx.total)}</td>
            <td>
                <div class="btn-action-group">
                    <button class="btn-print-trx" onclick="viewReceiptFromHistory('${trxKey(trx)}')"><i class="fa-solid fa-print"></i> Cetak</button>
                    <button class="btn-delete-trx" onclick="deleteTransaction('${trxKey(trx)}')"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
    updateAdminUI();
};

window.deleteTransaction = (trxId) => {
    if (!isAdmin) return;
    showWebConfirm(`Apakah Anda yakin ingin menghapus transaksi ${(transactions.find(t => trxKey(t) === trxId) || {}).id || trxId}?`, "Hapus Transaksi", () => {
        transactions = transactions.filter(t => trxKey(t) !== trxId);
        persistTransactions();
        syncAllViews();
    });
};

window.viewReceiptFromHistory = (trxId) => {
    const target = transactions.find(t => trxKey(t) === trxId);
    if (target) showReceiptModal(target);
};

const updateReportSummary = () => {
    let totalRevenue = 0;
    const itemSales = {};

    transactions.forEach(trx => {
        const trxTotal = Number(trx.total) || 0;
        totalRevenue += trxTotal;
        if (Array.isArray(trx.items)) {
            trx.items.forEach(item => {
                const name = item.name || "Produk";
                const qty = Number(item.qty) || 1;
                const price = Number(item.price) || 0;
                if (!itemSales[name]) itemSales[name] = { category: item.category || "umum", qty: 0, revenue: 0 };
                itemSales[name].qty += qty;
                itemSales[name].revenue += (price * qty);
            });
        }
    });

    const revEl = document.getElementById("statTotalRevenue");
    const ordEl = document.getElementById("statTotalOrders");
    const topEl = document.getElementById("statTopProduct");
    const reportTbody = document.getElementById("reportTableBody");

    if (revEl) revEl.textContent = formatRupiah(totalRevenue);
    if (ordEl) ordEl.textContent = transactions.length;

    let topProduct = "-";
    let maxQty = 0;
    for (const [name, data] of Object.entries(itemSales)) {
        if (data.qty > maxQty) { maxQty = data.qty; topProduct = name; }
    }
    if (topEl) topEl.textContent = topProduct;

    if (!reportTbody) return;
    reportTbody.innerHTML = Object.keys(itemSales).length === 0
        ? `<tr><td colspan="4" class="text-center">Belum ada data penjualan.</td></tr>`
        : Object.entries(itemSales).map(([name, d]) => `<tr><td><strong>${name}</strong></td><td>${d.category}</td><td>${d.qty} pcs</td><td>${formatRupiah(d.revenue)}</td></tr>`).join("");
};

const showReceiptModal = (trx) => {
    currentReceiptData = trx;
    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setText("rcStoreName", appSettings.storeName.toUpperCase());
    setText("rcStoreTagline", appSettings.slogan);
    setText("rcStoreAddress", appSettings.address);
    setText("rcStorePhone", "Telp: " + appSettings.phone);
    setText("rcTrxId", trx.id);

    const now = new Date();
    setText("rcDateTime", `${now.toLocaleDateString('id-ID')} ${now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`);
    setText("rcCashierName", trx.cashier || appSettings.cashierName || "Joee");
    setText("rcCustomer", trx.customer);
    setText("rcOrderType", trx.type);

    const itemsContainer = document.getElementById("rcItemsList");
    if (itemsContainer) {
        itemsContainer.innerHTML = (trx.items || []).map(item => `
            <div class="rc-item">
                <div class="rc-item-title">${item.name}</div>
                <div class="rc-item-calc"><span>${item.qty} x ${formatRupiah(item.price)}</span><span>${formatRupiah(item.price * item.qty)}</span></div>
            </div>
        `).join("");
    }

    setText("rcSubtotal", formatRupiah(trx.subtotal || trx.total));
    setText("rcTaxPercent", appSettings.taxRate);
    setText("rcTax", formatRupiah(trx.tax || 0));
    setText("rcGrandTotal", formatRupiah(trx.total));
    setText("rcPayMethod", trx.method);
    setText("rcPaid", formatRupiah(trx.paid || trx.total));
    setText("rcChange", formatRupiah(trx.change || 0));
    setText("rcFooterHeader", appSettings.receiptHeader);

    const footerMsg = document.getElementById("rcFooterMessage");
    if (footerMsg) footerMsg.innerHTML = appSettings.receiptFooter.replace(/\n/g, "<br>");

    const rModal = document.getElementById("receiptModal");
    if (rModal) rModal.classList.add("active");
};

// ==========================================================================
// INTEGRASI STATUS PEMBAYARAN QRIS REAL-TIME (FIREBASE SYNC + AUTO NOTIF)
// ==========================================================================
const updateQrisPaymentUI = (paid) => {
    isQrisPaid = paid;
    const badge = document.getElementById("qrisStatusBadge");
    const btnVerify = document.getElementById("btnVerifyQrisPaid");
    const btnReset = document.getElementById("btnResetQrisStatus");
    const btnConfirmPay = document.getElementById("btnConfirmPay");
    const payMethod = document.querySelector('input[name="payMethod"]:checked')?.value;

    if (badge) {
        if (paid) {
            badge.className = "qris-status-badge paid";
            badge.innerHTML = `<i class="fa-solid fa-circle-check"></i> <span id="qrisStatusText">Pembayaran QRIS Diterima (LUNAS)</span>`;
            if (btnVerify) btnVerify.style.display = "none";
            if (btnReset) btnReset.style.display = "inline-block";
            if (qrisCountdownInterval) clearInterval(qrisCountdownInterval);
        } else {
            badge.className = "qris-status-badge waiting";
            badge.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> <span id="qrisStatusText">Menunggu Pelanggan Scan & Bayar...</span>`;
            if (btnVerify) btnVerify.style.display = "inline-flex";
            if (btnReset) btnReset.style.display = "none";
        }
    }

    if (btnConfirmPay) {
        if (payMethod === "QRIS") {
            btnConfirmPay.disabled = !paid;
            btnConfirmPay.innerHTML = paid
                ? `<i class="fa-solid fa-circle-check"></i> Selesaikan Transaksi`
                : `<i class="fa-solid fa-hourglass-half"></i> Menunggu Pembayaran QRIS...`;
        } else {
            btnConfirmPay.disabled = false;
            btnConfirmPay.innerHTML = `<i class="fa-solid fa-circle-check"></i> Selesaikan Transaksi`;
        }
    }
};

const startQrisSession = (amount) => {
    updateQrisPaymentUI(false);
    currentQrisSessionId = "QRIS-" + Date.now();
    renderDynamicQrisCode(amount);

    let secondsLeft = 300;
    const timerEl = document.getElementById("qrisTimer");
    if (timerEl) timerEl.textContent = "05:00";
    if (qrisCountdownInterval) clearInterval(qrisCountdownInterval);

    qrisCountdownInterval = setInterval(() => {
        if (isQrisPaid) {
            clearInterval(qrisCountdownInterval);
            return;
        }
        secondsLeft--;
        if (secondsLeft <= 0) {
            clearInterval(qrisCountdownInterval);
            if (timerEl) timerEl.textContent = "Waktu Habis";
            return;
        }
        const m = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
        const s = String(secondsLeft % 60).padStart(2, "0");
        if (timerEl) timerEl.textContent = `${m}:${s}`;
    }, 1000);

    if (db) {
        const sessionRef = db.ref("sweet_memories/active_qris");
        const sessionStartTime = Date.now();

        sessionRef.set({
            sessionId: currentQrisSessionId,
            amount: Number(amount),
            status: "WAITING",
            createdAt: sessionStartTime
        });

        sessionRef.off("value");
        sessionRef.on("value", (snap) => {
            const data = snap.val();
            if (data && data.sessionId === currentQrisSessionId) {
                if (data.status === "PAID" && !isQrisPaid) {
                    updateQrisPaymentUI(true);
                    showWebToast("Pembayaran QRIS berhasil diterima! Mencetak struk...", "Pembayaran Berhasil", "success", "cash");
                    setTimeout(() => {
                        const btnPay = document.getElementById("btnConfirmPay");
                        if (btnPay && !btnPay.disabled) btnPay.click();
                    }, 700);
                }
            }
        });

        const notifRef = db.ref("sweet_memories/latest_notif");
        notifRef.off("value");
        notifRef.on("value", (snap) => {
            const notif = snap.val();
            if (!notif || isQrisPaid) return;

            let notifTime = Number(notif.timestamp) || Date.now();
            if (notifTime > 0 && notifTime < 1e12) notifTime *= 1000;
            const notifText = String(notif.text || "").replace(/[,.]00\b/g, "");
            const cleanDigits = notifText.replace(/[^\d]/g, "");
            const targetAmountStr = String(Math.round(Number(amount)));

            if (notifTime >= sessionStartTime - 15000 && cleanDigits.includes(targetAmountStr)) {
                updateQrisPaymentUI(true);
                sessionRef.update({
                    status: "PAID",
                    paidAt: Date.now(),
                    source: "AUTO_NOTIF"
                });
                showWebToast("Pembayaran QRIS berhasil diterima! Mencetak struk...", "Pembayaran Berhasil", "success", "cash");
                setTimeout(() => {
                    const btnPay = document.getElementById("btnConfirmPay");
                    if (btnPay && !btnPay.disabled) btnPay.click();
                }, 700);
            }
        });
    }
};

// ==========================================================================
// NAVIGASI & EVENT LISTENERS
// ==========================================================================
const closeMobileDrawers = () => {
    const sb = document.getElementById("sidebar");
    const cs = document.getElementById("cartSection");
    const bd = document.getElementById("mobileBackdrop");
    if (sb) sb.classList.remove("mobile-open");
    if (cs) cs.classList.remove("mobile-cart-open");
    if (bd) bd.classList.remove("active");
};

const switchToPage = (targetPage) => {
    if ((targetPage === "settings-page" || targetPage === "report-page" || targetPage === "history-page") && !isAdmin) {
        showWebAlert("Akses ditolak! Halaman ini hanya dapat dibuka oleh Admin.", "Akses Ditolak", "error");
        return;
    }

    document.querySelectorAll(".nav-link").forEach(l => l.classList.toggle("active", l.dataset.page === targetPage));
    document.querySelectorAll(".page-content").forEach(p => p.classList.toggle("active", p.id === targetPage));
    if (["history-page", "report-page", "pending-page"].includes(targetPage)) syncAllViews();
    if (window.innerWidth <= 768) closeMobileDrawers();
};

// ==========================================================================
// MANAJER STOK CEPAT (PENGATURAN > KELOLA PRODUK)
// ==========================================================================
const escapeHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const renderStockManager = () => {
    const tbody = document.getElementById("stockManagerBody");
    if (!tbody) return;

    if (menuItems.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" class="text-center">Belum ada produk di katalog.</td></tr>`;
        return;
    }

    tbody.innerHTML = menuItems.map(item => {
        const soldOut = isSoldOut(item);
        const stockLabel = !hasTrackedStock(item)
            ? `<span style="color:var(--text-secondary);">Tanpa batas</span>`
            : (soldOut
                ? `<strong style="color:var(--danger-color);">Habis (0)</strong>`
                : `<strong>${Number(item.stock)}</strong>`);
        return `
            <tr>
                <td>
                    <div style="display:flex; align-items:center; gap:8px;">
                        <img src="${item.img}" alt="${escapeHtml(item.name)}" style="width:28px; height:28px; border-radius:6px; object-fit:cover;" onerror="this.src='pict/logo/LOGO.png'">
                        <strong>${escapeHtml(item.name)}</strong>
                    </div>
                </td>
                <td>${stockLabel}</td>
                <td><input type="number" id="stockQty_${item.id}" class="input-meta" min="0" step="1" value="10" style="width:84px; padding:6px 8px; font-size:0.78rem;"></td>
                <td>
                    <div class="btn-action-group">
                        <button type="button" class="btn-print-trx" onclick="adjustProductStock(${item.id}, 'add')"><i class="fa-solid fa-plus"></i> Tambah</button>
                        <button type="button" class="btn-print-trx" onclick="adjustProductStock(${item.id}, 'set')"><i class="fa-solid fa-pen"></i> Set</button>
                    </div>
                </td>
            </tr>
        `;
    }).join("");
};

window.adjustProductStock = (productId, mode) => {
    if (!isAdmin) return;
    const product = menuItems.find(p => Number(p.id) === Number(productId));
    const input = document.getElementById(`stockQty_${productId}`);
    if (!product || !input) return;

    const qty = parseInt(input.value, 10);
    if (isNaN(qty) || qty < 0 || (mode === "add" && qty === 0)) {
        showWebAlert("Masukkan jumlah stok yang valid (angka bulat positif).", "Jumlah Tidak Valid", "error");
        return;
    }

    const before = hasTrackedStock(product) ? Number(product.stock) : 0;
    product.stock = mode === "add" ? before + qty : qty;

    persistCatalog();
    renderMenu();
    renderAdminCatalogTable();
    showWebToast(`Stok ${product.name} sekarang ${product.stock}.`, "Stok Diperbarui", "success");
};

// ==========================================================================
// EXPORT LAPORAN: EXCEL (.xls RAPI) & PDF (jsPDF + AutoTable)
// ==========================================================================
const prepareReportRows = () => {
    const rp = (num) => "Rp " + (Number(num) || 0).toLocaleString("id-ID");
    const totals = { qty: 0, subtotal: 0, tax: 0, total: 0 };
    const byMethod = {};

    const rows = transactions.map((t, index) => {
        const itemsList = Array.isArray(t.items) ? t.items : [];
        const items = itemsList.map(i => `${i.name} (${i.qty}x @ ${rp(i.price)})`);
        const qty = itemsList.reduce((sum, i) => sum + (Number(i.qty) || 1), 0);
        const subtotal = Number(t.subtotal ?? t.total) || 0;
        const tax = Number(t.tax ?? 0) || 0;
        const total = Number(t.total) || 0;

        totals.qty += qty;
        totals.subtotal += subtotal;
        totals.tax += tax;
        totals.total += total;

        const method = t.method || "-";
        if (!byMethod[method]) byMethod[method] = { count: 0, total: 0 };
        byMethod[method].count += 1;
        byMethod[method].total += total;

        return {
            no: index + 1,
            id: t.id,
            dateTime: `${t.date} ${t.time}`,
            customer: t.customer || "-",
            type: t.type || "-",
            items,
            qty,
            method,
            subtotal,
            tax,
            total,
            paid: Number(t.paid ?? t.total) || 0,
            change: Number(t.change ?? 0) || 0
        };
    });

    return { rows, totals, byMethod, rp };
};

const exportReportExcel = () => {
    if (transactions.length === 0) {
        showWebAlert("Belum ada data transaksi untuk di-export!", "Data Kosong", "info");
        return;
    }

    const { rows, totals, byMethod } = prepareReportRows();
    const printDate = new Date().toLocaleString("id-ID", { dateStyle: "full", timeStyle: "short" });

    // Format angka asli Excel (bisa dijumlah/difilter), bukan teks
    const RP = `mso-number-format:"\\0022Rp \\0022\\#\\,\\#\\#0";`;
    const QTY = `mso-number-format:"0\\0022 pcs\\0022";`;
    const TXT = `mso-number-format:"\\@";`;

    const bodyHTML = rows.map((r, i) => {
        const bg = i % 2 === 1 ? "#FBF6EE" : "#FFFFFF";
        const cell = (cls, val, extra = "") => `<td class="${cls}" style='background:${bg}; ${extra}'>${val}</td>`;
        const detail = r.items.length > 0
            ? r.items.map(x => "• " + escapeHtml(x)).join(`<br style="mso-data-placement:same-cell;">`)
            : "-";
        return `
            <tr>
                ${cell("c", r.no)}
                ${cell("c b", escapeHtml(r.id), TXT)}
                ${cell("c", escapeHtml(r.dateTime), TXT)}
                ${cell("l", escapeHtml(r.customer))}
                ${cell("c", escapeHtml(r.type))}
                ${cell("l", detail, "white-space:normal;")}
                ${cell("c b", r.qty, QTY)}
                ${cell("c", escapeHtml(r.method))}
                ${cell("n", r.subtotal, RP)}
                ${cell("n", r.tax, RP)}
                ${cell("n b", r.total, RP)}
                ${cell("n", r.paid, RP)}
                ${cell("n", r.change, RP)}
            </tr>
        `;
    }).join("");

    const summaryHTML = Object.entries(byMethod).map(([method, d]) => `
        <tr>
            <td class="sumlabel" colspan="4">${escapeHtml(method)}</td>
            <td class="sumval c" colspan="2">${d.count} transaksi</td>
            <td class="sumval n b" colspan="2" style='${RP}'>${d.total}</td>
        </tr>
    `).join("");

    const colWidths = [42, 95, 135, 150, 120, 310, 75, 85, 110, 90, 120, 120, 105];

    const excelTemplate = `
        <html xmlns:o="urn:schemas-microsoft-com:office:office"
              xmlns:x="urn:schemas-microsoft-com:office:excel"
              xmlns="http://www.w3.org/TR/REC-html40">
        <head>
            <meta charset="UTF-8">
            <!--[if gte mso 9]>
            <xml>
                <x:ExcelWorkbook>
                    <x:ExcelWorksheets>
                        <x:ExcelWorksheet>
                            <x:Name>Laporan Penjualan</x:Name>
                            <x:WorksheetOptions>
                                <x:FreezePanes/>
                                <x:FrozenNoSplit/>
                                <x:SplitHorizontal>4</x:SplitHorizontal>
                                <x:TopRowBottomPane>4</x:TopRowBottomPane>
                                <x:ActivePane>2</x:ActivePane>
                                <x:Panes>
                                    <x:Pane><x:Number>3</x:Number></x:Pane>
                                    <x:Pane><x:Number>2</x:Number></x:Pane>
                                </x:Panes>
                                <x:Zoom>90</x:Zoom>
                                <x:FitToPage/>
                                <x:Print>
                                    <x:FitWidth>1</x:FitWidth>
                                    <x:FitHeight>0</x:FitHeight>
                                    <x:ValidPrinterInfo/>
                                </x:Print>
                            </x:WorksheetOptions>
                            <x:PageSetup>
                                <x:Layout x:Orientation="Landscape"/>
                            </x:PageSetup>
                        </x:ExcelWorksheet>
                    </x:ExcelWorksheets>
                </x:ExcelWorkbook>
            </xml>
            <![endif]-->
            <style>
                body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; }
                table { border-collapse: collapse; }
                td, th { vertical-align: middle; }
                .banner { background: #4A2E2B; color: #FFF3E0; font-size: 18pt; font-weight: bold; height: 38px; padding: 6px 14px; border: none; }
                .sub { background: #F4EAE1; color: #5A4440; font-size: 10pt; padding: 5px 14px; border: none; }
                th { background: #FFD54F; color: #2B1A17; font-weight: bold; border: 1px solid #8C6D1F; padding: 8px 10px; text-align: center; height: 32px; font-size: 11pt; }
                td { border: 1px solid #D9CFC4; padding: 6px 10px; color: #2B1A17; }
                .c { text-align: center; }
                .l { text-align: left; }
                .n { text-align: right; }
                .b { font-weight: bold; }
                .total td { background: #4A2E2B; color: #FFF3E0; font-weight: bold; border: 1px solid #2B1A17; padding: 8px 10px; height: 32px; }
                .sumhead { background: #FFF3CD; color: #2B1A17; font-weight: bold; border: 1px solid #8C6D1F; padding: 6px 10px; }
                .sumlabel { background: #FFFDF7; font-weight: bold; }
                .sumval { background: #FFFFFF; }
            </style>
        </head>
        <body>
            <table>
                <colgroup>${colWidths.map(w => `<col width="${w}">`).join("")}</colgroup>
                <tr><td class="banner" colspan="13">LAPORAN PENJUALAN - ${escapeHtml(appSettings.storeName.toUpperCase())}</td></tr>
                <tr><td class="sub" colspan="13">${escapeHtml(appSettings.address)} | Telp: ${escapeHtml(appSettings.phone)}</td></tr>
                <tr><td class="sub" colspan="13">Dicetak pada: ${printDate} WIB &nbsp;•&nbsp; Total ${rows.length} transaksi</td></tr>
                <tr>
                    <th>No</th>
                    <th>ID Transaksi</th>
                    <th>Tanggal &amp; Waktu</th>
                    <th>Nama Pelanggan</th>
                    <th>Tipe Pelanggan</th>
                    <th>Detail Pesanan (Menu &amp; Jumlah)</th>
                    <th>Total Qty</th>
                    <th>Metode</th>
                    <th>Subtotal</th>
                    <th>Pajak</th>
                    <th>Total Bayar</th>
                    <th>Uang Diterima</th>
                    <th>Kembalian</th>
                </tr>
                ${bodyHTML}
                <tr class="total">
                    <td colspan="6" class="n">GRAND TOTAL (${rows.length} Transaksi)</td>
                    <td class="c" style='${QTY}'>${totals.qty}</td>
                    <td></td>
                    <td class="n" style='${RP}'>${totals.subtotal}</td>
                    <td class="n" style='${RP}'>${totals.tax}</td>
                    <td class="n" style='${RP}'>${totals.total}</td>
                    <td></td>
                    <td></td>
                </tr>
                <tr><td colspan="13" style="border:none; height:14px;"></td></tr>
                <tr>
                    <td class="sumhead" colspan="4">RINGKASAN METODE PEMBAYARAN</td>
                    <td class="sumhead c" colspan="2">Jumlah</td>
                    <td class="sumhead c" colspan="2">Total</td>
                </tr>
                ${summaryHTML}
            </table>
        </body>
        </html>
    `;

    const blob = new Blob(["\uFEFF" + excelTemplate], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Laporan_SweetMemories_${new Date().toISOString().slice(0, 10)}.xls`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
};

const loadExternalScript = (src) => new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && existing.dataset.loaded === "1") { resolve(); return; }
    const s = existing || document.createElement("script");
    s.src = src;
    s.async = true;
    s.addEventListener("load", () => { s.dataset.loaded = "1"; resolve(); });
    s.addEventListener("error", () => reject(new Error("Gagal memuat library PDF. Pastikan perangkat terhubung internet.")));
    if (!existing) document.head.appendChild(s);
});

const ensurePdfLibraries = async () => {
    if (!(window.jspdf && window.jspdf.jsPDF)) {
        await loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js");
    }
    if (typeof new window.jspdf.jsPDF().autoTable !== "function") {
        await loadExternalScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js");
    }
};

const exportReportPdf = async () => {
    if (transactions.length === 0) {
        showWebAlert("Belum ada data transaksi untuk di-export!", "Data Kosong", "info");
        return;
    }

    try {
        await ensurePdfLibraries();
    } catch (err) {
        showWebAlert(err.message, "Export PDF Gagal", "error");
        return;
    }

    try {
        const { jsPDF } = window.jspdf;
        const { rows, totals, byMethod, rp } = prepareReportRows();
        const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
        const pageW = doc.internal.pageSize.getWidth();
        const printDate = new Date().toLocaleString("id-ID", { dateStyle: "full", timeStyle: "short" });

        // Banner judul
        doc.setFillColor(74, 46, 43);
        doc.rect(0, 0, pageW, 26, "F");
        doc.setTextColor(255, 243, 224);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(17);
        doc.text(String(appSettings.storeName || "Sweet Memories").toUpperCase(), 10, 12);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text(`${appSettings.address || ""} | Telp: ${appSettings.phone || ""}`, 10, 19, { maxWidth: pageW - 90 });
        doc.setFont("helvetica", "bold");
        doc.setFontSize(12);
        doc.text("LAPORAN PENJUALAN", pageW - 10, 12, { align: "right" });
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text(`Dicetak: ${printDate} WIB`, pageW - 10, 19, { align: "right" });

        // Kartu ringkasan
        const cards = [
            ["Total Transaksi", `${rows.length} transaksi`],
            ["Total Item Terjual", `${totals.qty} pcs`],
            ["Total Omzet", rp(totals.total)]
        ];
        const cardW = (pageW - 20 - 2 * 6) / 3;
        cards.forEach(([label, value], i) => {
            const x = 10 + i * (cardW + 6);
            doc.setFillColor(255, 243, 205);
            doc.setDrawColor(140, 109, 31);
            doc.roundedRect(x, 31, cardW, 15, 2, 2, "FD");
            doc.setTextColor(90, 68, 64);
            doc.setFont("helvetica", "normal");
            doc.setFontSize(8);
            doc.text(label, x + 4, 37);
            doc.setTextColor(43, 26, 23);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(12);
            doc.text(value, x + 4, 43.5);
        });

        const methodText = Object.entries(byMethod)
            .map(([m, d]) => `${m}: ${rp(d.total)} (${d.count} trx)`)
            .join("   |   ");
        doc.setTextColor(90, 68, 64);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.text(`Metode pembayaran  ->  ${methodText}`, 10, 51);

        doc.autoTable({
            startY: 55,
            margin: { left: 10, right: 10, bottom: 14 },
            theme: "grid",
            showFoot: "lastPage",
            head: [["No", "ID", "Tanggal & Waktu", "Pelanggan", "Tipe", "Detail Pesanan", "Qty", "Metode", "Subtotal", "Pajak", "Total Bayar", "Diterima", "Kembalian"]],
            body: rows.map(r => [
                r.no,
                r.id,
                r.dateTime,
                r.customer,
                r.type,
                r.items.length ? r.items.map(x => "- " + x).join("\n") : "-",
                `${r.qty} pcs`,
                r.method,
                rp(r.subtotal),
                rp(r.tax),
                rp(r.total),
                rp(r.paid),
                rp(r.change)
            ]),
            foot: [[
                { content: `GRAND TOTAL (${rows.length} Transaksi)`, colSpan: 6, styles: { halign: "right" } },
                `${totals.qty} pcs`,
                "",
                rp(totals.subtotal),
                rp(totals.tax),
                rp(totals.total),
                "",
                ""
            ]],
            styles: { font: "helvetica", fontSize: 7, cellPadding: 1.8, textColor: [43, 26, 23], lineColor: [217, 207, 196], lineWidth: 0.2, valign: "middle" },
            headStyles: { fillColor: [255, 213, 79], textColor: [43, 26, 23], fontStyle: "bold", halign: "center", lineColor: [140, 109, 31] },
            footStyles: { fillColor: [74, 46, 43], textColor: [255, 243, 224], fontStyle: "bold", halign: "right" },
            alternateRowStyles: { fillColor: [251, 246, 238] },
            columnStyles: {
                0: { cellWidth: 9, halign: "center" },
                1: { cellWidth: 14, halign: "center", fontStyle: "bold" },
                2: { cellWidth: 24, halign: "center" },
                3: { cellWidth: 26 },
                4: { cellWidth: 22, halign: "center" },
                5: { cellWidth: 66 },
                6: { cellWidth: 11, halign: "center" },
                7: { cellWidth: 14, halign: "center" },
                8: { cellWidth: 20, halign: "right" },
                9: { cellWidth: 14, halign: "right" },
                10: { cellWidth: 20, halign: "right", fontStyle: "bold" },
                11: { cellWidth: 20, halign: "right" },
                12: { cellWidth: 17, halign: "right" }
            }
        });

        // Nomor halaman
        const pageCount = doc.getNumberOfPages();
        const pageH = doc.internal.pageSize.getHeight();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFont("helvetica", "normal");
            doc.setFontSize(7.5);
            doc.setTextColor(125, 100, 94);
            doc.text(`${appSettings.storeName || "Sweet Memories"} - Laporan Penjualan`, 10, pageH - 6);
            doc.text(`Halaman ${i} dari ${pageCount}`, pageW - 10, pageH - 6, { align: "right" });
        }

        doc.save(`Laporan_SweetMemories_${new Date().toISOString().slice(0, 10)}.pdf`);
        playSound("success");
    } catch (err) {
        showWebAlert("Terjadi kesalahan saat membuat PDF: " + err.message, "Export PDF Gagal", "error");
    }
};

const initEventListeners = () => {
    const appContainer = document.querySelector(".app-container");
    const sidebar = document.getElementById("sidebar");
    const cartSection = document.getElementById("cartSection");
    const mobileBackdrop = document.getElementById("mobileBackdrop");

    const on = (id, event, fn) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener(event, fn);
    };

    if (auth) {
        auth.onAuthStateChanged((user) => {
            const allowed = !!user && isAdminEmail(user.email);
            if (user && !allowed) {
                auth.signOut();
                showWebAlert("Akun ini tidak memiliki akses Admin.", "Akses Ditolak", "error");
            }
            isAdmin = allowed;
            applyRoleListeners();
            updateAdminUI();
            syncAllViews();
        });
    }

    on("btnAdminAuth", "click", () => {
        if (isAdmin && auth) {
            showWebConfirm("Keluar dari mode Admin? Web akan kembali ke Mode Tamu.", "Logout Admin", () => {
                auth.signOut();
            });
        } else {
            const lm = document.getElementById("adminLoginModal");
            const errEl = document.getElementById("loginErrorMsg");
            if (errEl) errEl.style.display = "none";
            if (lm) lm.classList.add("active");
        }
    });

    on("btnCloseLoginModal", "click", () => {
        const lm = document.getElementById("adminLoginModal");
        if (lm) lm.classList.remove("active");
    });

    on("btnSubmitAdminLogin", "click", () => {
        if (!auth) return;
        const email = document.getElementById("adminEmail").value.trim();
        const pass = document.getElementById("adminPassword").value;
        const errEl = document.getElementById("loginErrorMsg");

        auth.signInWithEmailAndPassword(email, pass)
            .then(() => {
                document.getElementById("adminLoginModal").classList.remove("active");
                document.getElementById("adminPassword").value = "";
            })
            .catch(() => {
                if (errEl) {
                    errEl.textContent = "Email atau password Admin salah!";
                    errEl.style.display = "block";
                }
            });
    });

    on("sidebarToggle", "click", () => {
        if (sidebar) sidebar.classList.toggle("collapsed");
        if (appContainer) appContainer.classList.toggle("sidebar-collapsed");
    });

    on("mobileSidebarToggle", "click", () => {
        if (sidebar) sidebar.classList.add("mobile-open");
        if (mobileBackdrop) mobileBackdrop.classList.add("active");
    });

    on("mobileCartToggle", "click", () => {
        if (cartSection) cartSection.classList.add("mobile-cart-open");
        if (mobileBackdrop) mobileBackdrop.classList.add("active");
    });

    on("mobileCloseCart", "click", closeMobileDrawers);
    on("mobileBackdrop", "click", closeMobileDrawers);

    document.querySelectorAll(".nav-link").forEach(link => {
        link.addEventListener("click", (e) => {
            e.preventDefault();
            switchToPage(link.dataset.page);
        });
    });

    on("categoryContainer", "click", (e) => {
        const btn = e.target.closest(".cat-btn");
        if (!btn) return;
        document.querySelectorAll(".cat-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        activeCategory = btn.dataset.category;
        renderMenu();
    });

    on("searchInput", "input", (e) => {
        searchQuery = e.target.value;
        renderMenu();
    });

    on("customerName", "input", (e) => {
        if (e.target.value.trim()) {
            e.target.classList.remove("input-error");
        }
    });

    on("btnClearCart", "click", () => {
        cart = [];
        updateCartUI();
    });

    const submitOrderToPending = async () => {
        if (cart.length === 0 || isSubmittingOrder) return;
        if (!validateCustomerNameRequired()) return;

        isSubmittingOrder = true;
        const queueNo = cartQueueNo || await getNextQueueNumber();
        isSubmittingOrder = false;

        const now = new Date();
        const custInput = document.getElementById("customerName");
        const customer = custInput.value.trim();
        const subtotal = cart.reduce((acc, item) => acc + (item.price * item.qty), 0);
        const total = subtotal + (subtotal * (appSettings.taxRate / 100)) + appSettings.serviceFee;

        const newOrder = {
            id: String(queueNo),
            uid: makeUid(),
            queueNo,
            deviceId: getDeviceId(),
            createdAt: Date.now(),
            time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            customer,
            type: currentOrderType,
            items: cart.map(({ img, stock, ...rest }) => ({ ...rest })),
            total,
            status: "PENDING"
        };

        if (db) {
            db.ref(`sweet_memories/pendingOrders/${newOrder.deviceId}/${newOrder.uid}`).set(newOrder)
                .then(() => {
                    cart = [];
                    if (custInput) custInput.value = "";
                    updateCartUI();
                    if (window.innerWidth <= 768) closeMobileDrawers();
                    if (!isAdmin) {
                        showWebAlert(
                            `Pesanan masuk ke Antrean Pending dengan nomor #${queueNo}! Silakan konfirmasi via WhatsApp & unduh bukti pesanan untuk dicek Admin.`,
                            "Pesanan Pending Terkirim",
                            "success"
                        );
                        switchToPage("pending-page");
                    } else {
                        showWebAlert("Pesanan berhasil disimpan ke Antrean Pending.", "Antrean Tersimpan", "success");
                    }
                })
                .catch((err) => {
                    showWebAlert("Gagal mengirim pesanan ke server: " + err.message, "Gagal Mengirim", "error");
                });
        } else {
            pendingOrders.unshift(newOrder);
            localStorage.setItem("sweet_memories_pending", JSON.stringify(pendingOrders));
            cart = [];
            if (custInput) custInput.value = "";
            updateCartUI();
            updatePendingUI();
            if (!isAdmin) {
                showWebAlert(
                    `Pesanan masuk ke Antrean Pending dengan nomor #${queueNo}! Silakan konfirmasi via WhatsApp & unduh bukti pesanan untuk dicek Admin.`,
                    "Pesanan Pending Terkirim",
                    "success"
                );
                switchToPage("pending-page");
            }
        }
    };

    on("btnHoldOrder", "click", () => {
        if (!isAdmin || cart.length === 0) return;
        submitOrderToPending();
    });

    on("btnCheckout", "click", () => {
        if (cart.length === 0) return;
        if (!validateCustomerNameRequired()) return;

        if (!isAdmin) {
            submitOrderToPending();
            return;
        }
        const subtotal = cart.reduce((acc, item) => acc + (item.price * item.qty), 0);
        const grandTotal = subtotal + (subtotal * (appSettings.taxRate / 100)) + appSettings.serviceFee;
        const modalTotal = document.getElementById("modalTotal");
        const cashAmountInput = document.getElementById("cashAmount");
        const changeAmountEl = document.getElementById("changeAmount");
        const paymentModal = document.getElementById("paymentModal");

        if (modalTotal) modalTotal.textContent = formatRupiah(grandTotal);
        if (cashAmountInput) cashAmountInput.value = "";
        if (changeAmountEl) changeAmountEl.textContent = "Rp 0";

        const cashRadio = document.querySelector('input[name="payMethod"][value="Cash"]');
        if (cashRadio) { cashRadio.checked = true; cashRadio.dispatchEvent(new Event('change')); }
        if (paymentModal) paymentModal.classList.add("active");
    });

    on("btnCloseModal", "click", () => {
        const pm = document.getElementById("paymentModal");
        if (pm) pm.classList.remove("active");
        if (qrisCountdownInterval) clearInterval(qrisCountdownInterval);
        if (db) {
            db.ref("sweet_memories/active_qris").off("value");
            db.ref("sweet_memories/latest_notif").off("value");
        }
    });

    document.querySelectorAll('input[name="payMethod"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            document.querySelectorAll('.pay-method').forEach(m => m.classList.remove('active'));
            e.target.closest('.pay-method').classList.add('active');
            const cashGroup = document.getElementById("cashGroup");
            const qrisGroup = document.getElementById("qrisGroup");
            const qrisImage = document.getElementById("qrisImage");

            if (e.target.value === 'QRIS') {
                if (cashGroup) cashGroup.style.display = 'none';
                if (qrisGroup) qrisGroup.style.display = 'block';
                if (qrisImage) qrisImage.src = "pict/img/QRISBarcode.jpeg";

                const subtotal = cart.reduce((acc, item) => acc + (item.price * item.qty), 0);
                const grandTotal = subtotal + (subtotal * (appSettings.taxRate / 100)) + appSettings.serviceFee;
                startQrisSession(grandTotal);
            } else {
                if (cashGroup) cashGroup.style.display = 'flex';
                if (qrisGroup) qrisGroup.style.display = 'none';
                if (qrisCountdownInterval) clearInterval(qrisCountdownInterval);
                updateQrisPaymentUI(false);
            }
        });
    });

    on("btnVerifyQrisPaid", "click", () => {
        updateQrisPaymentUI(true);
        if (db && currentQrisSessionId) {
            db.ref("sweet_memories/active_qris").update({
                status: "PAID",
                paidAt: Date.now()
            });
        }
        showWebToast("Pembayaran QRIS berhasil diterima! Mencetak struk...", "Pembayaran Berhasil", "success", "cash");

        setTimeout(() => {
            const btnPay = document.getElementById("btnConfirmPay");
            if (btnPay && !btnPay.disabled) {
                btnPay.click();
            }
        }, 700);
    });

    on("btnResetQrisStatus", "click", () => {
        updateQrisPaymentUI(false);
        if (db && currentQrisSessionId) {
            db.ref("sweet_memories/active_qris").update({ status: "WAITING" });
        }
    });

    on("cashAmount", "input", (e) => {
        const subtotal = cart.reduce((acc, item) => acc + (item.price * item.qty), 0);
        const grandTotal = subtotal + (subtotal * (appSettings.taxRate / 100)) + appSettings.serviceFee;
        const change = (parseFloat(e.target.value) || 0) - grandTotal;
        const changeEl = document.getElementById("changeAmount");
        if (changeEl) changeEl.textContent = change >= 0 ? formatRupiah(change) : "Uang Kurang";
    });

    document.querySelectorAll(".btn-quick").forEach(btn => {
        btn.addEventListener("click", () => {
            const subtotal = cart.reduce((acc, item) => acc + (item.price * item.qty), 0);
            const grandTotal = subtotal + (subtotal * (appSettings.taxRate / 100)) + appSettings.serviceFee;
            const cashInput = document.getElementById("cashAmount");
            if (cashInput) {
                cashInput.value = btn.dataset.val === "exact" ? grandTotal : btn.dataset.val;
                cashInput.dispatchEvent(new Event("input"));
            }
        });
    });

    on("btnConfirmPay", "click", async () => {
        if (!isAdmin || isProcessingPayment) return;
        if (!validateCustomerNameRequired()) return;

        const custInput = document.getElementById("customerName");
        const customer = custInput.value.trim();
        const payRadio = document.querySelector('input[name="payMethod"]:checked');
        const payMethod = payRadio ? payRadio.value : "Cash";
        const subtotal = cart.reduce((acc, item) => acc + (item.price * item.qty), 0);
        const tax = subtotal * (appSettings.taxRate / 100);
        const grandTotal = subtotal + tax + appSettings.serviceFee;

        if (payMethod === "QRIS" && !isQrisPaid) {
            showWebAlert("Pelanggan belum menyelesaikan pembayaran QRIS. Konfirmasi pembayaran masuk terlebih dahulu!", "Menunggu Pembayaran", "error");
            return;
        }

        let paidAmount = grandTotal;
        let changeAmount = 0;

        if (payMethod === "Cash") {
            const cashInput = document.getElementById("cashAmount");
            paidAmount = (cashInput && parseFloat(cashInput.value)) || 0;
            if (paidAmount < grandTotal) {
                showWebAlert("Jumlah uang tunai yang diterima kurang!", "Pembayaran Gagal", "error");
                return;
            }
            changeAmount = paidAmount - grandTotal;
        }

        const shortages = findStockShortage(cart);
        if (shortages.length > 0) {
            showWebAlert(
                "Stok tidak mencukupi: " + shortages.map(s => `${s.name} (sisa ${s.have}, diminta ${s.need})`).join(", "),
                "Stok Tidak Cukup",
                "error"
            );
            return;
        }

        isProcessingPayment = true;
        const queueNo = cartQueueNo || await getNextQueueNumber();
        isProcessingPayment = false;

        const now = new Date();
        const trx = {
            id: String(queueNo),
            uid: makeUid(),
            queueNo,
            time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            date: now.toLocaleDateString('id-ID'),
            cashier: appSettings.cashierName || "Joee",
            customer,
            type: currentOrderType,
            method: payMethod,
            items: cart.map(item => ({ id: item.id, productId: resolveProductIdFromItem(item), name: item.name, price: Number(item.price), qty: Number(item.qty), category: item.category })),
            subtotal,
            tax,
            total: grandTotal,
            paid: paidAmount,
            change: changeAmount
        };

        deductStockForItems(cart);
        transactions.unshift(trx);
        persistTransactions();
        syncAllViews();

        if (payMethod === "QRIS" && db) {
            db.ref("sweet_memories/active_qris").remove();
            db.ref("sweet_memories/latest_notif").off("value");
        }
        isQrisPaid = false;

        cart = [];
        if (custInput) custInput.value = "";
        updateCartUI();

        const pm = document.getElementById("paymentModal");
        if (pm) pm.classList.remove("active");
        if (window.innerWidth <= 768) closeMobileDrawers();

        if (payMethod === "Cash") playSound("cash");
        showReceiptModal(trx);
        if (appSettings.autoPrint) {
            if (btPrinterCharacteristic && btPrinterCharacteristic.service && btPrinterCharacteristic.service.device.gatt.connected) {
                printReceiptBluetooth(trx);
            } else {
                setTimeout(() => window.print(), 400);
            }
        }
    });

    on("beadVariantType", "change", populateCustomVariantPrices);
    on("btnCloseCustomModal", "click", () => {
        const cm = document.getElementById("customBeadModal");
        if (cm) cm.classList.remove("active");
    });

    on("btnConfirmCustomBead", "click", () => {
        if (!selectedCustomProduct) return;
        const config = customProductVariants[selectedCustomProduct.customKey];
        const typeSel = document.getElementById("beadVariantType");

        if (config && config.singleSelectOnly) {
            if (!typeSel) return;
            const chosenType = typeSel.value;
            addToCart({
                id: `${selectedCustomProduct.customKey}_${chosenType.replace(/\s+/g, '_')}`,
                name: `${selectedCustomProduct.name} (${chosenType})`,
                price: Number(config.fixedPrice || selectedCustomProduct.price),
                category: selectedCustomProduct.category,
                productId: selectedCustomProduct.id,
                img: selectedCustomProduct.img
            });
        } else {
            const priceSel = document.getElementById("beadVariantPrice");
            if (!priceSel) return;
            const opt = priceSel.options[priceSel.selectedIndex];
            if (!opt) return;
            addToCart({
                id: `${selectedCustomProduct.customKey}_${opt.dataset.name.replace(/\s+/g, '_')}`,
                name: `${selectedCustomProduct.name} (${opt.dataset.name})`,
                price: parseFloat(opt.value),
                category: selectedCustomProduct.category,
                productId: selectedCustomProduct.id,
                img: selectedCustomProduct.img
            });
        }

        const cm = document.getElementById("customBeadModal");
        if (cm) cm.classList.remove("active");
    });

    // Event Listener Editor Produk, Upload Foto & Varian Custom (Admin)
    on("btnOpenAddProductModal", "click", () => openProductEditorModal(null));
    on("btnCloseProductEditor", "click", () => {
        const pm = document.getElementById("productEditorModal");
        if (pm) pm.classList.remove("active");
    });
    on("editProductImgFile", "change", async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;

        const imgEl = document.getElementById("editProductImg");
        const imgPreview = document.getElementById("editProductImgPreview");
        const imgStatus = document.getElementById("editProductImgStatus");

        if (imgStatus) imgStatus.textContent = "Memproses & mengompresi foto...";
        try {
            const compressedBase64 = await compressProductImageFile(file);
            if (imgEl) imgEl.value = compressedBase64;
            if (imgPreview) imgPreview.src = compressedBase64;
            if (imgStatus) imgStatus.textContent = "✓ Foto siap disimpan (" + file.name + ")";
        } catch (err) {
            if (imgStatus) imgStatus.textContent = "Gagal memuat foto: " + err.message;
        }
    });
    on("editProductType", "change", (e) => {
        const varBox = document.getElementById("customVariantEditorBox");
        if (varBox) varBox.style.display = e.target.value === "custom" ? "block" : "none";
    });
    on("btnAddVariantRow", "click", () => {
        appendVariantRowHTML("", document.getElementById("editProductPrice")?.value || "", "Pilihan Varian");
    });
    on("btnSaveProductEditor", "click", () => {
        if (!isAdmin) return;
        const idRaw = document.getElementById("editProductId").value;
        const name = document.getElementById("editProductName").value.trim();
        const category = document.getElementById("editProductCategory").value;
        const price = parseFloat(document.getElementById("editProductPrice").value) || 0;
        const type = document.getElementById("editProductType").value;
        const img = document.getElementById("editProductImg").value.trim() || "pict/logo/LOGO.png";
        const stockRaw = (document.getElementById("editProductStock")?.value ?? "").trim();
        const stockParsed = parseInt(stockRaw, 10);
        const stock = (stockRaw === "" || isNaN(stockParsed)) ? null : Math.max(0, stockParsed);

        if (!name) {
            showWebAlert("Nama produk wajib diisi!", "Input Tidak Lengkap", "error");
            return;
        }

        const isCustom = type === "custom";
        let customKey = null;

        if (isCustom) {
            const existingProd = idRaw ? menuItems.find(p => Number(p.id) === Number(idRaw)) : null;
            customKey = (existingProd && existingProd.customKey) ? existingProd.customKey : ("custom_" + Date.now());
            const catLabel = document.getElementById("editVariantCategoryLabel").value.trim() || "Pilihan Varian";
            const rows = document.querySelectorAll("#variantRowsContainer .variant-editor-row");
            const categoriesMap = {};

            rows.forEach(row => {
                const vCat = row.querySelector(".var-cat-input").value.trim() || "Pilihan Varian";
                const vName = row.querySelector(".var-name-input").value.trim();
                const vPrice = parseFloat(row.querySelector(".var-price-input").value);
                if (vName) {
                    if (!categoriesMap[vCat]) categoriesMap[vCat] = [];
                    categoriesMap[vCat].push({
                        name: vName,
                        price: !isNaN(vPrice) ? vPrice : price
                    });
                }
            });

            if (Object.keys(categoriesMap).length === 0) {
                showWebAlert("Produk Custom minimal harus memiliki 1 varian rasa/jenis!", "Varian Kosong", "error");
                return;
            }

            const iconMap = { makanan: "fa-cookie-bite", minuman: "fa-glass-water", aksesoris: "fa-gem" };
            customProductVariants[customKey] = {
                modalTitle: `Pilih Varian ${name}`,
                icon: iconMap[category] || "fa-tags",
                categoryLabel: catLabel,
                optionLabel: "Varian Rasa & Harga",
                categories: categoriesMap
            };
        }

        if (idRaw) {
            const idx = menuItems.findIndex(p => Number(p.id) === Number(idRaw));
            if (idx > -1) {
                if (!isCustom && menuItems[idx].customKey) {
                    delete customProductVariants[menuItems[idx].customKey];
                }
                menuItems[idx] = {
                    ...menuItems[idx],
                    name,
                    category,
                    price,
                    img,
                    isCustom,
                    ...(isCustom ? { customKey } : {})
                };
                if (!isCustom) delete menuItems[idx].customKey;
                if (stock === null) delete menuItems[idx].stock;
                else menuItems[idx].stock = stock;
            }
        } else {
            const maxId = menuItems.reduce((m, p) => Math.max(m, Number(p.id) || 0), 0);
            const newProd = {
                id: maxId + 1,
                name,
                category,
                price,
                img,
                isCustom,
                ...(isCustom ? { customKey } : {})
            };
            if (stock !== null) newProd.stock = stock;
            menuItems.push(newProd);
        }

        persistCatalog();
        renderMenu();
        renderAdminCatalogTable();
        document.getElementById("productEditorModal").classList.remove("active");
        showWebAlert("Katalog produk & varian berhasil diperbarui!", "Produk Tersimpan", "success");
    });

    on("btnPrintBluetooth80", "click", () => {
        if (currentReceiptData) printReceiptBluetooth(currentReceiptData);
    });
    on("btnPrintReceiptNow", "click", () => window.print());
    on("btnCloseReceiptModal", "click", () => {
        const rm = document.getElementById("receiptModal");
        if (rm) rm.classList.remove("active");
    });

    document.querySelectorAll(".type-btn").forEach(btn => {
        btn.addEventListener("click", (e) => {
            document.querySelectorAll(".type-btn").forEach(b => b.classList.remove("active"));
            e.target.classList.add("active");
            currentOrderType = e.target.dataset.type;
        });
    });

    document.querySelectorAll(".setting-tab").forEach(tab => {
        tab.addEventListener("click", () => {
            document.querySelectorAll(".setting-tab").forEach(t => t.classList.remove("active"));
            document.querySelectorAll(".setting-panel").forEach(p => p.classList.remove("active"));
            tab.classList.add("active");
            const panel = document.getElementById(tab.dataset.tab);
            if (panel) panel.classList.add("active");
        });
    });

    on("btnSaveSettings", "click", () => {
        if (!isAdmin) return;
        const getVal = (id) => { const el = document.getElementById(id); return el ? el.value : ""; };
        appSettings.storeName = getVal("cfgStoreName");
        appSettings.cashierName = getVal("cfgCashierName").trim() || "Joee";
        appSettings.slogan = getVal("cfgSlogan");
        appSettings.address = getVal("cfgAddress");
        appSettings.phone = getVal("cfgPhone");
        appSettings.taxRate = parseFloat(getVal("cfgTaxRate")) || 0;
        appSettings.serviceFee = parseFloat(getVal("cfgServiceFee")) || 0;
        appSettings.receiptHeader = getVal("cfgReceiptHeader");
        appSettings.receiptFooter = getVal("cfgReceiptFooter");
        const ap = document.getElementById("cfgAutoPrint");
        appSettings.autoPrint = ap ? ap.checked : true;
        const sndCfg = document.getElementById("cfgSoundEnabled");
        appSettings.soundEnabled = sndCfg ? sndCfg.checked : true;
        const volCfg = document.getElementById("cfgSoundVolume");
        appSettings.soundVolume = volCfg ? Number(volCfg.value) : 70;

        localStorage.setItem("sweet_memories_settings", JSON.stringify(appSettings));
        if (db) db.ref("sweet_memories/settings").set(appSettings);
        persistCatalog();
        applySettingsToForm();
        updateCartUI();
        showWebAlert("Pengaturan sistem & katalog berhasil disimpan!", "Berhasil Disimpan", "success");
    });

    on("btnClearHistory", "click", () => {
        if (!isAdmin) return;
        showWebConfirm("Hapus seluruh riwayat transaksi di semua perangkat?", "Hapus Semua Riwayat", () => {
            transactions = [];
            persistTransactions();
            syncAllViews();
        });
    });

    on("btnBackupData", "click", () => {
        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify({ settings: appSettings, catalog: { menuItems, customProductVariants }, transactions, pendingOrders }, null, 2));
        const a = document.createElement('a');
        a.href = dataStr;
        a.download = `Backup_Kasir_SweetMemories_${Date.now()}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
    });

    on("btnExportExcel", "click", exportReportExcel);
    on("btnExportPdf", "click", exportReportPdf);
};

document.addEventListener("DOMContentLoaded", () => {
    injectEnhancementUI();
    injectEventStatusUI();
    queueCounter = Number(localStorage.getItem(QUEUE_LOCAL_KEY)) || 0;
    updateQueueCounterLabel();
    renderSidebarCopyright();
    initEventListeners();
    loadSettings();
    initRealtimeCloudSync();
    startRealtimeClock();
    renderMenu();
    updateAdminUI();
});

// ==========================================================================
// POPUP POSTER PROMOSI (AUTO SLIDE & DYNAMIC ISLAND GLASS)
// ==========================================================================
document.addEventListener("DOMContentLoaded", () => {
    const promoModal = document.getElementById("promoPosterModal");
    const btnClosePromo = document.getElementById("btnClosePromoModal");
    const track = document.getElementById("promoSlidesTrack");
    const dotsContainer = document.getElementById("promoIslandDots");
    const btnPrev = document.getElementById("btnPromoPrev");
    const btnNext = document.getElementById("btnPromoNext");

    if (!promoModal || !track) return;

    const slides = track.querySelectorAll(".promo-slide");
    const totalSlides = slides.length;
    let currentIndex = 0;
    let autoSlideTimer = null;

    if (dotsContainer) {
        dotsContainer.innerHTML = "";
        slides.forEach((_, idx) => {
            const dot = document.createElement("button");
            dot.type = "button";
            dot.className = "promo-dot" + (idx === 0 ? " active" : "");
            dot.addEventListener("click", () => {
                goToSlide(idx);
                restartAutoSlide();
            });
            dotsContainer.appendChild(dot);
        });
    }

    const updateSlider = () => {
        track.style.transform = `translateX(-${currentIndex * 100}%)`;
        if (dotsContainer) {
            dotsContainer.querySelectorAll(".promo-dot").forEach((d, i) => {
                d.classList.toggle("active", i === currentIndex);
            });
        }
    };

    const goToSlide = (index) => {
        currentIndex = (index + totalSlides) % totalSlides;
        updateSlider();
    };

    const startAutoSlide = () => {
        if (totalSlides <= 1) return;
        stopAutoSlide();
        autoSlideTimer = setInterval(() => {
            goToSlide(currentIndex + 1);
        }, 3500);
    };

    const stopAutoSlide = () => {
        if (autoSlideTimer) {
            clearInterval(autoSlideTimer);
            autoSlideTimer = null;
        }
    };

    const restartAutoSlide = () => {
        stopAutoSlide();
        startAutoSlide();
    };

    if (totalSlides <= 1) {
        if (btnPrev) btnPrev.style.display = "none";
        if (btnNext) btnNext.style.display = "none";
        if (dotsContainer) dotsContainer.style.display = "none";
    } else {
        if (btnPrev) btnPrev.addEventListener("click", () => { goToSlide(currentIndex - 1); restartAutoSlide(); });
        if (btnNext) btnNext.addEventListener("click", () => { goToSlide(currentIndex + 1); restartAutoSlide(); });
    }

    setTimeout(() => {
        promoModal.classList.add("active");
        startAutoSlide();
    }, 400);

    const closePromo = () => {
        promoModal.classList.remove("active");
        stopAutoSlide();
    };

    if (btnClosePromo) btnClosePromo.addEventListener("click", closePromo);
    promoModal.addEventListener("click", (e) => {
        if (e.target === promoModal) closePromo();
    });
});

// ==========================================================================
// TOGGLE MODE GELAP & MODE TERANG (TERSIMPAN OTOMATIS DI BROWSER)
// ==========================================================================
document.addEventListener("DOMContentLoaded", () => {
    const btnTheme = document.getElementById("btnThemeToggle");
    const themeIcon = document.getElementById("themeToggleIcon");

    const applyTheme = (mode) => {
        const isDark = mode === "dark";
        document.body.classList.toggle("dark-mode", isDark);
        if (themeIcon) {
            themeIcon.className = isDark ? "fa-solid fa-sun" : "fa-solid fa-moon";
        }
    };

    const savedTheme = localStorage.getItem("sweet_memories_theme") || "light";
    applyTheme(savedTheme);

    if (btnTheme) {
        btnTheme.addEventListener("click", () => {
            const nextTheme = document.body.classList.contains("dark-mode") ? "light" : "dark";
            localStorage.setItem("sweet_memories_theme", nextTheme);
            applyTheme(nextTheme);
        });
    }
});
