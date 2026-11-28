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
    autoPrint: true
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
const showWebToast = (message, title = "Notifikasi", type = "success") => {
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

    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(880, audioCtx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1174.66, audioCtx.currentTime + 0.12);
        gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.25);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.25);
    } catch (e) {}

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

    if (menuItems.length === 0) {
        tbody.innerHTML = `<tr><td colspan="5" class="text-center">Belum ada produk di katalog.</td></tr>`;
        return;
    }

    const catLabels = { makanan: "Makanan", minuman: "Minuman", aksesoris: "Aksesoris" };

    menuItems.forEach(item => {
        const tr = document.createElement("tr");
        const badgeType = item.isCustom
            ? `<span class="pending-badge-type" style="background: rgba(74, 124, 89, 0.15); color: var(--success-color);">Custom Varian</span>`
            : `<span class="pending-badge-type">Reguler</span>`;

        tr.innerHTML = `
            <td>
                <div style="display:flex; align-items:center; gap:8px;">
                    <img src="${item.img}" alt="${item.name}" style="width:32px; height:32px; border-radius:6px; object-fit:cover;" onerror="this.src='pict/logo/LOGO.png'">
                    <strong>${item.name}</strong>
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

    if (productId !== null) {
        const product = menuItems.find(p => Number(p.id) === Number(productId));
        if (!product) return;

        titleEl.innerHTML = `<i class="fa-solid fa-pen-to-square"></i> Edit Produk & Varian`;
        idEl.value = product.id;
        nameEl.value = product.name;
        catEl.value = product.category || "makanan";
        priceEl.value = product.price || 0;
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
    const order = pendingOrders.find(p => p.id === pendingId);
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
    const order = pendingOrders.find(p => p.id === pendingId);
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
        '.nav-link[data-page="report-page"]',
        '.nav-link[data-page="settings-page"]'
    ];
    restrictedNavs.forEach(selector => {
        const navEl = document.querySelector(selector);
        if (navEl) navEl.style.display = isAdmin ? "" : "none";
    });

    const reportPage = document.getElementById("report-page");
    const settingsPage = document.getElementById("settings-page");
    if (!isAdmin && ((reportPage && reportPage.classList.contains("active")) || (settingsPage && settingsPage.classList.contains("active")))) {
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
};

const persistPending = () => {
    localStorage.setItem("sweet_memories_pending", JSON.stringify(pendingOrders));
    if (db) {
        db.ref("sweet_memories/pendingOrders").set(pendingOrders);
    }
};

const initRealtimeCloudSync = () => {
    if (!db) return;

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

    db.ref("sweet_memories/transactions").on("value", (snapshot) => {
        const cloudData = snapshot.val();
        transactions = cloudData ? (Array.isArray(cloudData) ? cloudData : Object.values(cloudData)) : [];
        localStorage.setItem("sweet_memories_transactions", JSON.stringify(transactions));
        syncAllViews();
    });

    let isFirstPendingLoad = true;
    db.ref("sweet_memories/pendingOrders").on("value", (snapshot) => {
        const cloudPending = snapshot.val();
        const newList = cloudPending ? (Array.isArray(cloudPending) ? cloudPending : Object.values(cloudPending)) : [];
        if (!isFirstPendingLoad && isAdmin && newList.length > pendingOrders.length) {
            const latest = newList[newList.length - 1];
            showWebToast(
                `Pesanan baru dari ${latest.customer || "Pelanggan"} (${formatRupiah(latest.total)}) masuk ke antrean!`,
                "Pesanan Baru Masuk",
                "info"
            );
        }
        isFirstPendingLoad = false;
        pendingOrders = newList;
        localStorage.setItem("sweet_memories_pending", JSON.stringify(pendingOrders));
        updatePendingUI();
    });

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

    filteredMenu.forEach(item => {
        const config = item.isCustom ? customProductVariants[item.customKey] : null;
        const isFixedPriceCustom = config && config.singleSelectOnly;
        const priceLabel = (item.isCustom && !isFixedPriceCustom)
            ? `Mulai ${formatRupiah(item.price)}`
            : formatRupiah(item.price);

        const card = document.createElement("div");
        card.className = "menu-card";
        card.innerHTML = `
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
    const existingIndex = cart.findIndex(item => String(item.id) === String(product.id) || item.name === product.name);
    if (existingIndex > -1) {
        cart[existingIndex].qty += 1;
    } else {
        cart.push({ ...product, qty: 1 });
    }
    updateCartUI();
};

window.updateQty = (id, delta) => {
    const index = cart.findIndex(item => String(item.id) === String(id));
    if (index > -1) {
        cart[index].qty += delta;
        if (cart[index].qty <= 0) cart.splice(index, 1);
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
                    <button type="button" class="btn-resume-pending" onclick="resumePendingOrder('${order.id}')">
                        <i class="fa-solid fa-cart-arrow-down"></i> Lanjutkan ke Kasir
                    </button>
                    <button type="button" class="btn-delete-trx" onclick="deletePendingOrder('${order.id}')">
                        <i class="fa-solid fa-trash-can"></i>
                    </button>
                </div>
            `
            : `
                <div class="guest-pending-actions">
                    <button type="button" class="btn-wa-confirm" onclick="confirmPendingViaWhatsApp('${order.id}')">
                        <i class="fa-brands fa-whatsapp"></i> Konfirmasi ke Admin via WhatsApp
                    </button>
                    <button type="button" class="btn-download-status" style="width: 100%;" onclick="downloadPendingStatusImage('${order.id}', 'png')">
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
                        <small style="color: var(--text-secondary);"><i class="fa-regular fa-clock"></i> ${order.time} • ${order.id}</small>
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
    const target = pendingOrders.find(p => p.id === pendingId);
    if (!target) return;

    const proceedResume = () => {
        cart = (target.items || []).map(item => ({ ...item }));
        const custInput = document.getElementById("customerName");
        if (custInput) custInput.value = (target.customer.startsWith("Antrean #") || target.customer.startsWith("Tamu #")) ? "" : target.customer;
        currentOrderType = target.type;

        document.querySelectorAll(".type-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.type === currentOrderType));
        pendingOrders = pendingOrders.filter(p => p.id !== pendingId);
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
        pendingOrders = pendingOrders.filter(p => p.id !== pendingId);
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
                    <button class="btn-print-trx" onclick="viewReceiptFromHistory('${trx.id}')"><i class="fa-solid fa-print"></i> Cetak</button>
                    <button class="btn-delete-trx" onclick="deleteTransaction('${trx.id}')"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
    updateAdminUI();
};

window.deleteTransaction = (trxId) => {
    if (!isAdmin) return;
    showWebConfirm(`Apakah Anda yakin ingin menghapus transaksi ${trxId}?`, "Hapus Transaksi", () => {
        transactions = transactions.filter(t => t.id !== trxId);
        persistTransactions();
        syncAllViews();
    });
};

window.viewReceiptFromHistory = (trxId) => {
    const target = transactions.find(t => t.id === trxId);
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
                    showWebToast("Pembayaran QRIS berhasil diterima! Mencetak struk...", "Pembayaran Berhasil", "success");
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
                showWebToast("Pembayaran QRIS berhasil diterima! Mencetak struk...", "Pembayaran Berhasil", "success");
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
    if ((targetPage === "settings-page" || targetPage === "report-page") && !isAdmin) {
        showWebAlert("Akses ditolak! Halaman ini hanya dapat dibuka oleh Admin.", "Akses Ditolak", "error");
        return;
    }

    document.querySelectorAll(".nav-link").forEach(l => l.classList.toggle("active", l.dataset.page === targetPage));
    document.querySelectorAll(".page-content").forEach(p => p.classList.toggle("active", p.id === targetPage));
    if (["history-page", "report-page", "pending-page"].includes(targetPage)) syncAllViews();
    if (window.innerWidth <= 768) closeMobileDrawers();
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
            isAdmin = !!user;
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

    const submitOrderToPending = () => {
        if (cart.length === 0) return;
        if (!validateCustomerNameRequired()) return;

        const now = new Date();
        const custInput = document.getElementById("customerName");
        const customer = custInput.value.trim();
        const subtotal = cart.reduce((acc, item) => acc + (item.price * item.qty), 0);
        const total = subtotal + (subtotal * (appSettings.taxRate / 100)) + appSettings.serviceFee;

        const newOrder = {
            id: "PEND-" + Date.now().toString().slice(-4),
            time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            customer,
            type: currentOrderType,
            items: cart.map(i => ({ ...i })),
            total,
            status: "PENDING"
        };

        if (db) {
            db.ref("sweet_memories/pendingOrders").push(newOrder)
                .then(() => {
                    cart = [];
                    if (custInput) custInput.value = "";
                    updateCartUI();
                    if (window.innerWidth <= 768) closeMobileDrawers();
                    if (!isAdmin) {
                        showWebAlert(
                            "Pesanan masuk ke Antrean Pending! Silakan konfirmasi via WhatsApp & unduh bukti pesanan untuk dicek Admin.",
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
                    "Pesanan masuk ke Antrean Pending! Silakan konfirmasi via WhatsApp & unduh bukti pesanan untuk dicek Admin.",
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
        showWebToast("Pembayaran QRIS berhasil diterima! Mencetak struk...", "Pembayaran Berhasil", "success");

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

    on("btnConfirmPay", "click", () => {
        if (!isAdmin) return;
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

        const now = new Date();
        const trx = {
            id: "SM-" + Date.now().toString().slice(-4),
            time: now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
            date: now.toLocaleDateString('id-ID'),
            cashier: appSettings.cashierName || "Joee",
            customer,
            type: currentOrderType,
            method: payMethod,
            items: cart.map(item => ({ id: item.id, name: item.name, price: Number(item.price), qty: Number(item.qty), category: item.category })),
            subtotal,
            tax,
            total: grandTotal,
            paid: paidAmount,
            change: changeAmount
        };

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

    on("btnExportExcel", "click", () => {
        if (transactions.length === 0) {
            showWebAlert("Belum ada data transaksi untuk di-export!", "Data Kosong", "info");
            return;
        }

        const formatRpClean = (num) => "Rp " + (Number(num) || 0).toLocaleString("id-ID");

        let totalOmsetKeseluruhan = 0;
        let totalItemTerjual = 0;

        const rowsHTML = transactions.map((t, index) => {
            const itemsList = Array.isArray(t.items) ? t.items : [];
            const detailPesanan = itemsList.length > 0
                ? itemsList.map(i => `• ${i.name} (${i.qty}x @ ${formatRpClean(i.price)})`).join("<br>")
                : "-";
            const qtyTotalTrx = itemsList.reduce((sum, i) => sum + (Number(i.qty) || 1), 0);

            totalOmsetKeseluruhan += Number(t.total) || 0;
            totalItemTerjual += qtyTotalTrx;

            const rowBg = index % 2 === 1 ? "#FFFDF7" : "#FFFFFF";

            return `
                <tr style="background-color: ${rowBg};">
                    <td style="text-align: center;">${index + 1}</td>
                    <td style="text-align: center; font-weight: bold;">${t.id}</td>
                    <td style="text-align: center;">${t.date} ${t.time}</td>
                    <td>${t.customer}</td>
                    <td style="text-align: center;">${t.type}</td>
                    <td style="line-height: 1.5;">${detailPesanan}</td>
                    <td style="text-align: center; font-weight: bold;">${qtyTotalTrx} pcs</td>
                    <td style="text-align: center;">${t.method}</td>
                    <td style="text-align: right;">${formatRpClean(t.subtotal ?? t.total)}</td>
                    <td style="text-align: right;">${formatRpClean(t.tax ?? 0)}</td>
                    <td style="text-align: right; font-weight: bold; color: #3E2421;">${formatRpClean(t.total)}</td>
                    <td style="text-align: right;">${formatRpClean(t.paid ?? t.total)}</td>
                    <td style="text-align: right;">${formatRpClean(t.change ?? 0)}</td>
                </tr>
            `;
        }).join("");

        const printDate = new Date().toLocaleString("id-ID", {
            dateStyle: "full",
            timeStyle: "short"
        });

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
                                    <x:DisplayGridlines/>
                                </x:WorksheetOptions>
                            </x:ExcelWorksheet>
                        </x:ExcelWorksheets>
                    </x:ExcelWorkbook>
                </xml>
                <![endif]-->
                <style>
                    body { font-family: Calibri, Arial, sans-serif; font-size: 11pt; }
                    table { border-collapse: collapse; width: 100%; }
                    .title-box { font-size: 15pt; font-weight: bold; color: #3E2421; padding: 6px 0; }
                    .sub-box { font-size: 10pt; color: #555555; padding-bottom: 10px; }
                    th {
                        background-color: #FFD54F;
                        color: #2B1A17;
                        font-weight: bold;
                        border: 1px solid #8C6D1F;
                        padding: 12px 14px;
                        text-align: center;
                        vertical-align: middle;
                        font-size: 11pt;
                    }
                    td {
                        border: 1px solid #CFC6BC;
                        padding: 10px 14px;
                        vertical-align: top;
                        mso-number-format: "\\@";
                    }
                    .total-footer td {
                        background-color: #FFF3CD;
                        font-weight: bold;
                        border: 1px solid #8C6D1F;
                        padding: 11px 14px;
                        font-size: 11pt;
                    }
                </style>
            </head>
            <body>
                <table>
                    <tr>
                        <td colspan="13" style="border: none; padding: 4px 0;" class="title-box">
                            LAPORAN PENJUALAN - ${appSettings.storeName.toUpperCase()}
                        </td>
                    </tr>
                    <tr>
                        <td colspan="13" style="border: none; padding: 0 0 12px 0;" class="sub-box">
                            ${appSettings.address} | Telp: ${appSettings.phone} • Dicetak pada: ${printDate} WIB
                        </td>
                    </tr>
                    <thead>
                        <tr>
                            <th style="width: 45px;">No</th>
                            <th style="width: 100px;">ID Transaksi</th>
                            <th style="width: 145px;">Tanggal & Waktu</th>
                            <th style="width: 165px;">Nama Pelanggan</th>
                            <th style="width: 125px;">Tipe Pelanggan</th>
                            <th style="width: 310px;">Detail Pesanan (Menu & Jumlah)</th>
                            <th style="width: 95px;">Total Qty</th>
                            <th style="width: 95px;">Metode</th>
                            <th style="width: 120px;">Subtotal</th>
                            <th style="width: 100px;">Pajak</th>
                            <th style="width: 130px;">Total Bayar</th>
                            <th style="width: 130px;">Uang Diterima</th>
                            <th style="width: 120px;">Kembalian</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHTML}
                    </tbody>
                    <tfoot>
                        <tr class="total-footer">
                            <td colspan="6" style="text-align: right;">GRAND TOTAL (${transactions.length} Transaksi)</td>
                            <td style="text-align: center;">${totalItemTerjual} pcs</td>
                            <td></td>
                            <td></td>
                            <td></td>
                            <td style="text-align: right;">${formatRpClean(totalOmsetKeseluruhan)}</td>
                            <td colspan="2"></td>
                        </tr>
                    </tfoot>
                </table>
            </body>
            </html>
        `;

        const blob = new Blob(["\uFEFF" + excelTemplate], {
            type: "application/vnd.ms-excel;charset=utf-8;"
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Laporan_SweetMemories_${new Date().toISOString().slice(0, 10)}.xls`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    });
};

document.addEventListener("DOMContentLoaded", () => {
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
