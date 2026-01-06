const express = require("express");
const midtransClient = require("midtrans-client");
const cors = require("cors");
const bodyParser = require("body-parser");
const nodemailer = require("nodemailer");
const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json({ limit: "50mb" }));
app.use(bodyParser.urlencoded({ limit: "50mb", extended: true }));
app.use(express.static("public"));

// Increase timeout for all routes
app.use((req, res, next) => {
  req.setTimeout(300000); // 5 minutes
  res.setTimeout(300000); // 5 minutes
  next();
});

// ========================================
// EMAIL CONFIGURATION WITH ENHANCED LOGGING
// ========================================

let transporter = null;
let emailConfigValid = false;

function initializeEmailTransporter() {
  try {
    console.log("📧 ========================================");
    console.log("📧 INITIALIZING EMAIL CONFIGURATION");
    console.log("📧 ========================================");

    // Validate environment variables
    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASSWORD) {
      console.error("❌ EMAIL_USER or EMAIL_PASSWORD not set in .env file");
      console.error("📝 Please add these to your .env file:");
      console.error("   EMAIL_USER=your-email@gmail.com");
      console.error("   EMAIL_PASSWORD=your-app-password");
      return false;
    }

    console.log("✅ Email credentials found in environment");
    console.log("📧 EMAIL_USER:", process.env.EMAIL_USER);
    console.log(
      "🔑 EMAIL_PASSWORD:",
      process.env.EMAIL_PASSWORD ? "***SET***" : "NOT SET"
    );

    transporter = nodemailer.createTransport({
      service: "gmail",
      host: "smtp.gmail.com",
      port: 587,
      secure: false,
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASSWORD,
      },
      tls: {
        rejectUnauthorized: false,
      },
      debug: true, // Enable debug output
      logger: true, // Log to console
    });

    console.log("✅ Nodemailer transporter created");
    return true;
  } catch (error) {
    console.error("❌ Error initializing email transporter:", error);
    return false;
  }
}

// Initialize transporter
initializeEmailTransporter();

// Verify email configuration on startup
async function verifyEmailConfiguration() {
  if (!transporter) {
    console.error("❌ Transporter not initialized");
    return false;
  }

  try {
    console.log("🔍 Verifying email configuration...");
    await transporter.verify();
    console.log("✅ Email server is ready to send messages");
    emailConfigValid = true;
    return true;
  } catch (error) {
    console.error("❌ Email configuration error:", error);
    console.error("📝 Common issues:");
    console.error("   1. Use App Password, not regular Gmail password");
    console.error(
      "   2. Enable 2FA and generate App Password at: https://myaccount.google.com/apppasswords"
    );
    console.error("   3. Check EMAIL_USER and EMAIL_PASSWORD in .env file");
    emailConfigValid = false;
    return false;
  }
}

// Verify on startup
verifyEmailConfiguration();

// ========================================
// MIDTRANS CONFIGURATION
// ========================================

const snap = new midtransClient.Snap({
  isProduction: process.env.MIDTRANS_IS_PRODUCTION === "true",
  serverKey: process.env.MIDTRANS_SERVER_KEY,
  clientKey: process.env.MIDTRANS_CLIENT_KEY,
});

// ========================================
// PAYMENT FEES CONFIGURATION
// ========================================

const PAYMENT_FEES = {
  bca: { percent: 0, fixed: 4000, name: "BCA Virtual Account" },
  bni: { percent: 0, fixed: 4000, name: "BNI Virtual Account" },
  bri: { percent: 0, fixed: 4000, name: "BRI Virtual Account" },
  permata: { percent: 0, fixed: 4000, name: "Permata Virtual Account" },
  cimb: { percent: 0, fixed: 4000, name: "CIMB Niaga Virtual Account" },
  mandiri: { percent: 0, fixed: 4000, name: "Mandiri Virtual Account" },
  other_va: { percent: 0, fixed: 4000, name: "Other Bank Virtual Account" },
  gopay: { percent: 2, fixed: 0, name: "GoPay" },
  shopeepay: { percent: 2, fixed: 0, name: "ShopeePay" },
  qris: { percent: 0.7, fixed: 0, name: "QRIS" },
  credit_card: { percent: 2.9, fixed: 2000, name: "Credit Card" },
  indomaret: { percent: 0, fixed: 5000, name: "Indomaret" },
  alfamart: { percent: 0, fixed: 5000, name: "Alfamart" },
  akulaku: { percent: 1.7, fixed: 0, name: "Akulaku PayLater" },
  kredivo: { percent: 2, fixed: 0, name: "Kredivo" },
  bca_klikpay: { percent: 0, fixed: 4000, name: "BCA KlikPay" },
  cimb_clicks: { percent: 0, fixed: 4000, name: "CIMB Clicks" },
  danamon_online: { percent: 0, fixed: 4000, name: "Danamon Online Banking" },
  bri_epay: { percent: 0.7, fixed: 0, name: "BRI e-Pay" },
  default: { percent: 5, fixed: 0, name: "Metode Lainnya" },
};

// ========================================
// UTILITY FUNCTIONS
// ========================================

function formatRupiah(amount) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    minimumFractionDigits: 0,
  }).format(amount);
}

function calculateAdminFee(amount, paymentMethod = "default") {
  const fee = PAYMENT_FEES[paymentMethod] || PAYMENT_FEES["default"];
  const percentFee = Math.round(amount * (fee.percent / 100));
  const totalFee = percentFee + fee.fixed;
  return totalFee;
}

function getFeeDetails(paymentMethod = "default") {
  return PAYMENT_FEES[paymentMethod] || PAYMENT_FEES["default"];
}

function calculateTotal(amount, paymentMethod = "default") {
  return amount + calculateAdminFee(amount, paymentMethod);
}

async function createInvoicePDF(paymentData) {
  return new Promise((resolve, reject) => {
    try {
      console.log("📄 Creating PDF invoice for order:", paymentData.orderId);

      const doc = new PDFDocument({
        size: 'A4',
        margins: { top: 0, bottom: 0, left: 0, right: 0 }
      });

      const fileName = `Invoice-${paymentData.orderId}.pdf`;
      const tempDir = path.join(__dirname, "temp");

      if (!fs.existsSync(tempDir)) {
        fs.mkdirSync(tempDir, { recursive: true });
        console.log("📁 Created temp directory:", tempDir);
      }

      const filePath = path.join(tempDir, fileName);
      const stream = fs.createWriteStream(filePath);

      stream.on("error", (error) => {
        console.error("❌ Stream error:", error);
        reject(error);
      });

      doc.pipe(stream);

      const pageWidth = doc.page.width;
      const pageHeight = doc.page.height;

      doc.save(); 

      const watermarkText = "PAID";
      const wmFontSize = 40; 
      doc.fontSize(wmFontSize).font("Helvetica-Bold");
      doc.fillColor("#FF0000").opacity(0.04); 

      const textWidth = doc.widthOfString(watermarkText);
      const textHeight = doc.heightOfString(watermarkText);
      const horizontalGap = 20; 
      const verticalGap = 15; 
      
      const stepX = textWidth + horizontalGap;
      const stepY = textHeight + verticalGap;

      doc.rotate(-40, { origin: [pageWidth / 2, pageHeight / 2] });

      const buffer = Math.max(pageWidth, pageHeight) * 1.2;
      const startX = (pageWidth / 2) - buffer;
      const endX = (pageWidth / 2) + buffer;
      const startY = (pageHeight / 2) - buffer;
      const endY = (pageHeight / 2) + buffer;

      let rowCount = 0;
      for (let y = startY; y < endY; y += stepY) {
          // Efek selang-seling: geser baris ganjil
          const xOffset = (rowCount % 2 !== 0) ? (stepX / 2) : 0;
          for (let x = startX; x < endX; x += stepX) {
              doc.text(watermarkText, x + xOffset, y, { lineBreak: false });
          }
          rowCount++;
      }

      doc.restore(); 
      doc.opacity(1);

      doc.rect(0, 0, pageWidth, 150).fill("#3155E7");
      
      doc.fontSize(32)
        .fillColor("#FFFFFF")
        .font("Helvetica-Bold")
        .text("INVOICE – BUKTI BAYAR", 0, 55, { 
          width: pageWidth, 
          align: "center" 
        });
      
      doc.fontSize(16)
        .font("Helvetica")
        .text("Bayar ke Renar", 0, 105, { 
          width: pageWidth, 
          align: "center" 
        });

      let y = 190;
      const leftMargin = 60;
      const labelWidth = 170;

      // --- ORDER DETAILS ---
      doc.fontSize(12).fillColor("#3155E7").font("Helvetica-Bold").text("ORDER DETAILS", leftMargin, y);
      y += 28;
      doc.fontSize(11).fillColor("#000000").font("Helvetica");

      const orderData = [
        ["Order ID", paymentData.orderId],
        ["Tanggal", paymentData.date],
        ["Waktu", paymentData.time],
        ["Metode Pembayaran", paymentData.paymentMethod || "Metode Lainnya"]
      ];

      orderData.forEach(([label, value]) => {
        doc.text(label, leftMargin, y);
        doc.text(`: ${value}`, leftMargin + labelWidth, y);
        y += 20;
      });

      y += 15;

      // --- CUSTOMER DETAILS ---
      doc.fontSize(12).fillColor("#3155E7").font("Helvetica-Bold").text("CUSTOMER DETAILS", leftMargin, y);
      y += 28;
      doc.fontSize(11).fillColor("#000000").font("Helvetica");

      const customerData = [
        ["Nama", paymentData.name],
        ["Email", paymentData.email],
        ["No. Telepon", paymentData.phone],
        ["Perihal", paymentData.perihal]
      ];

      customerData.forEach(([label, value]) => {
        doc.text(label, leftMargin, y);
        doc.text(`: ${value || "-"}`, leftMargin + labelWidth, y, {
          width: pageWidth - leftMargin - labelWidth - 60
        });
        
        if (label === "Perihal") {
          const textHeight = doc.heightOfString(`: ${value || "-"}`, {
            width: pageWidth - leftMargin - labelWidth - 60
          });
          y += textHeight + 5;
        } else {
          y += 20;
        }
      });

      y += 15;

      // --- RINCIAN PEMBAYARAN ---
      doc.fontSize(12).fillColor("#3155E7").font("Helvetica-Bold").text("PAYMENT DETAILS", leftMargin, y);
      y += 28;
      doc.fontSize(11).fillColor("#000000").font("Helvetica");

      doc.text("Subtotal", leftMargin, y);
      doc.text(formatRupiah(paymentData.subtotal), leftMargin + labelWidth, y, {
        width: pageWidth - leftMargin - labelWidth - 60, align: "right"
      });
      y += 20;

      const adminFeeLabel = `Biaya Admin (${paymentData.feeDescription || "5%"})`;
      doc.text(adminFeeLabel, leftMargin, y);
      doc.text(formatRupiah(paymentData.adminFee), leftMargin + labelWidth, y, {
        width: pageWidth - leftMargin - labelWidth - 60, align: "right"
      });
      y += 35;

      const boxLeft = 45;
      const boxWidth = pageWidth - 90;
      const boxHeight = 55;
      
      doc.rect(boxLeft, y, boxWidth, boxHeight).fill("#3155E7");
      
      const labelFontSize = 13;
      const valueFontSize = 15;
      // Rumus Center Vertical: (Tinggi Box - Tinggi Font) / 2
      const verticalOffset = (boxHeight - valueFontSize) / 2;
      const textYPosition = y + verticalOffset;

      doc.fontSize(labelFontSize)
        .fillColor("#FFFFFF")
        .font("Helvetica-Bold")
        .text("Total Pembayaran", boxLeft + 15, textYPosition + 1); 
      
      doc.fontSize(valueFontSize)
        .text(formatRupiah(paymentData.totalAmount), boxLeft + 15, textYPosition, {
          width: boxWidth - 30,
          align: "right"
        });

      doc.fontSize(10)
        .fillColor("#666666")
        .font("Helvetica")
        .text("Terima kasih atas pembayaran Anda!", 0, pageHeight - 60, { 
            width: pageWidth, 
            align: "center" 
        });

      doc.end();

      stream.on("finish", () => {
        console.log(`✅ PDF created successfully: ${filePath}`);
        resolve(filePath);
      });
      
    } catch (error) {
      console.error("❌ Error creating PDF:", error);
      reject(error);
    }
  });
}

// ========================================
// EMAIL SENDING FUNCTIONS (IMPROVED)
// ========================================

async function sendEmail(mailOptions, recipientType) {
  const startTime = Date.now();

  try {
    console.log(`\n📧 ========================================`);
    console.log(`📧 SENDING EMAIL TO ${recipientType}`);
    console.log(`📧 ========================================`);
    console.log(`📧 From: ${mailOptions.from}`);
    console.log(`📧 To: ${mailOptions.to}`);
    console.log(`📧 Subject: ${mailOptions.subject}`);
    console.log(`📧 Attachments: ${mailOptions.attachments?.length || 0}`);

    // Check if transporter is initialized
    if (!transporter) {
      throw new Error("Email transporter not initialized");
    }

    // Check if email config is valid
    if (!emailConfigValid) {
      console.warn(
        "⚠️ Email configuration was invalid at startup, retrying verification..."
      );
      const isValid = await verifyEmailConfiguration();
      if (!isValid) {
        throw new Error("Email configuration is invalid");
      }
    }

    console.log(`⏳ Sending email...`);
    const info = await transporter.sendMail(mailOptions);
    const duration = Date.now() - startTime;

    console.log(`✅ Email sent successfully to ${recipientType}!`);
    console.log(`📧 Message ID: ${info.messageId}`);
    console.log(`📧 Response: ${info.response}`);
    console.log(`⏱️ Duration: ${duration}ms`);
    console.log(`📧 ========================================\n`);

    return { success: true, messageId: info.messageId, duration };
  } catch (error) {
    const duration = Date.now() - startTime;

    console.error(`❌ ========================================`);
    console.error(`❌ EMAIL FAILED TO ${recipientType}`);
    console.error(`❌ ========================================`);
    console.error(`❌ Error Code: ${error.code}`);
    console.error(`❌ Error Message: ${error.message}`);
    console.error(`❌ Duration: ${duration}ms`);

    if (error.code === "EAUTH") {
      console.error(`❌ AUTHENTICATION ERROR:`);
      console.error(`   - Check if EMAIL_USER is correct`);
      console.error(`   - Use App Password, not regular password`);
      console.error(
        `   - Generate App Password at: https://myaccount.google.com/apppasswords`
      );
    } else if (error.code === "ECONNECTION") {
      console.error(`❌ CONNECTION ERROR:`);
      console.error(`   - Check internet connection`);
      console.error(`   - Check if Gmail SMTP is accessible`);
    }

    console.error(`❌ Full Error:`, error);
    console.error(`❌ ========================================\n`);

    return { success: false, error: error.message, code: error.code, duration };
  }
}

async function sendInvoiceToAdmin(paymentData) {
  try {
    console.log("\n🔵 ========================================");
    console.log("🔵 ADMIN INVOICE PROCESS STARTED");
    console.log("🔵 Order ID:", paymentData.orderId);
    console.log("🔵 ========================================");

    const pdfPath = await createInvoicePDF(paymentData);
    console.log("✅ PDF created, preparing email...");

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: "raynar0612abiyudiera@gmail.com",
      subject: `Bayar ke Renar - ${paymentData.orderId}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <div style="background: #3155E7; padding: 30px; text-align: center; color: white;">
            <h1>Pembayaran Diterima!</h1>
          </div>
          
          <div style="padding: 30px; background: #f8f9fa;">
            <p style="font-size: 16px; color: #333;"><strong>Halo Admin,</strong></p>
            <p>Pembayaran telah berhasil diterima dari customer berikut:</p>
            
            <div style="background: white; padding: 20px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #3155E7;">
              <h3 style="color: #3155E7; margin-top: 0;">Detail Pembayaran</h3>
              <table style="width: 100%; border-collapse: collapse;">
                <tr><td style="padding: 8px 0; color: #666; width: 40%;">Order ID:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.orderId
                    }</td></tr>
                <tr><td style="padding: 8px 0; color: #666;">Nama Customer:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.name
                    }</td></tr>
                <tr><td style="padding: 8px 0; color: #666;">Email:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.email
                    }</td></tr>
                <tr><td style="padding: 8px 0; color: #666;">No. Telepon:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.phone
                    }</td></tr>
                <tr><td style="padding: 8px 0; color: #666;">Perihal:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.perihal
                    }</td></tr>
                <tr><td style="padding: 8px 0; color: #666;">Metode Pembayaran:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.paymentMethod || "-"
                    }</td></tr>
                <tr><td style="padding: 8px 0; color: #666;">Tanggal:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.date
                    }</td></tr>
                <tr><td style="padding: 8px 0; color: #666;">Waktu:</td>
                    <td style="padding: 8px 0; font-weight: bold;">${
                      paymentData.time
                    }</td></tr>
              </table>
              
              <div style="background: #f8f9fa; padding: 15px; border-radius: 8px; margin-top: 20px;">
                <table style="width: 100%;">
                  <tr><td style="padding: 5px 0; color: #666;">Subtotal:</td>
                      <td style="padding: 5px 0; text-align: right; font-weight: bold;">${formatRupiah(
                        paymentData.subtotal
                      )}</td></tr>
                  <tr><td style="padding: 5px 0; color: #666;">Biaya Admin (${
                    paymentData.feeDescription || "5%"
                  }):</td>
                      <td style="padding: 5px 0; text-align: right; font-weight: bold;">${formatRupiah(
                        paymentData.adminFee
                      )}</td></tr>
                </table>
              </div>
              
              <div style="background: #3155E7; color: white; padding: 15px; border-radius: 8px; margin-top: 10px;">
                <table style="width: 100%;">
                  <tr><td style="font-size: 14px; font-weight: bold;">Total Diterima:</td>
                      <td style="font-size: 20px; font-weight: bold; text-align: right;">${formatRupiah(
                        paymentData.totalAmount
                      )}</td></tr>
                </table>
              </div>
            </div>
            <div style="background: #fff3cd; padding: 15px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ffc107;">
              <p style="margin: 0; color: #856404; font-size: 13px;">
                Invoice pembayaran customer terlampir dalam email ini. Silakan cek sebagai bukti pembayaran.
              </p>
            </div>
            <p style="margin-top: 30px; color: #999; font-size: 12px; text-align: center;">
              Email ini dikirim otomatis oleh sistem Bayar ke Renar
            </p>
          </div>
        </div>
      `,
      attachments: [
        {
          filename: `Invoice-${paymentData.orderId}.pdf`,
          path: pdfPath,
        },
      ],
    };

    const result = await sendEmail(mailOptions, "ADMIN");

    // Clean up PDF file
    try {
      if (fs.existsSync(pdfPath)) {
        fs.unlinkSync(pdfPath);
        console.log("🗑️ PDF file cleaned up:", pdfPath);
      }
    } catch (cleanupError) {
      console.error("⚠️ Error cleaning up PDF:", cleanupError);
    }

    return result;
  } catch (error) {
    console.error("❌ Error in sendInvoiceToAdmin:", error);
    return { success: false, error: error.message };
  }
}

async function sendInvoiceToCustomer(paymentData) {
  try {
    console.log("\n🟢 ========================================");
    console.log("🟢 CUSTOMER INVOICE PROCESS STARTED");
    console.log("🟢 Order ID:", paymentData.orderId);
    console.log("🟢 Customer Email:", paymentData.email);
    console.log("🟢 ========================================");

    const pdfPath = await createInvoicePDF(paymentData);
    console.log("✅ PDF created, preparing email...");

    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: paymentData.email,
      subject: `Bayar ke Renar - ${paymentData.orderId}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <div style="background: #3155E7; padding: 30px; text-align: center; color: white;">
            <h1 style="margin: 10px 0 0 0;">Pembayaran Berhasil!</h1>
            <p style="margin :0 0 10px 0; font-size: 14px; opacity: 0.9;">Terima kasih telah melakukan pembayaran</p>
          </div>
          
          <div style="padding: 30px; background: #f8f9fa;">
            <p style="margin: 0; font-size: 16px; color: #333;"><strong>Halo ${
              paymentData.name
            },</strong></p>
            <p style="margin: 0;">Pembayaran Anda telah berhasil diproses. Berikut adalah detail transaksi Anda:</p>
            
            <div style="background: white; padding: 20px; border-radius: 10px; margin: 20px 0; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
              <h3 style="color: #3155E7; margin-top: 0;">Informasi Pembayaran</h3>
              <table style="width: 100%; border-collapse: collapse;">
                <tr style="border-bottom: 1px solid #f0f0f0;">
                  <td style="padding: 12px 0; color: #666; width: 40%;">Order ID:</td>
                  <td style="padding: 12px 0; font-weight: bold; color: #333;">${
                    paymentData.orderId
                  }</td>
                </tr>
                <tr style="border-bottom: 1px solid #f0f0f0;">
                  <td style="padding: 12px 0; color: #666;">Tanggal & Waktu:</td>
                  <td style="padding: 12px 0; font-weight: bold; color: #333;">${
                    paymentData.date
                  }, ${paymentData.time}</td>
                </tr>
                <tr style="border-bottom: 1px solid #f0f0f0;">
                  <td style="padding: 12px 0; color: #666;">Metode Pembayaran:</td>
                  <td style="padding: 12px 0; font-weight: bold; color: #333;">${
                    paymentData.paymentMethod || "-"
                  }</td>
                </tr>
                <tr>
                  <td style="padding: 12px 0; color: #666;">Perihal:</td>
                  <td style="padding: 12px 0; font-weight: bold; color: #333;">${
                    paymentData.perihal
                  }</td>
                </tr>
              </table>
            </div>
            
            <div style="background: white; padding: 20px; border-radius: 10px; margin: 20px 0; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
              <h3 style="color: #3155E7; margin-top: 0;">Rincian Pembayaran</h3>
              <table style="width: 100%; border-collapse: collapse;">
                <tr>
                  <td style="padding: 8px 0; color: #666;">Subtotal:</td>
                  <td style="padding: 8px 0; text-align: right; font-weight: 600; color: #333;">${formatRupiah(
                    paymentData.subtotal
                  )}</td>
                </tr>
                <tr style="border-bottom: 2px solid #f0f0f0;">
                  <td style="padding: 8px 0 16px 0; color: #666;">Biaya Admin (${
                    paymentData.feeDescription || "5%"
                  }):</td>
                  <td style="padding: 8px 0 16px 0; text-align: right; font-weight: 600; color: #333;">${formatRupiah(
                    paymentData.adminFee
                  )}</td>
                </tr>
                <tr>
                  <td style="padding: 16px 0 8px 0; font-size: 16px; font-weight: bold; color: #333;">Total Dibayar:</td>
                  <td style="padding: 16px 0 8px 0; text-align: right; font-size: 20px; font-weight: bold; color: #3155E7;">${formatRupiah(
                    paymentData.totalAmount
                  )}</td>
                </tr>
              </table>
            </div>
            
            <div style="background: #fff3cd; padding: 15px; border-radius: 8px; margin: 20px 0; border-left: 4px solid #ffc107;">
              <p style="margin: 0; color: #856404; font-size: 13px;">
                Invoice pembayaran Anda terlampir dalam email ini. Silakan simpan sebagai bukti pembayaran.
              </p>
            </div>
            
            <div style="text-align: center; margin: 30px 0;">
              <p style="color: #666; font-size: 14px; margin-bottom: 10px;">Butuh bantuan?</p>
              <p style="color: #3155E7; font-size: 14px; margin: 0;">Hubungi kami di: <strong>raynar0612abiyudiera@gmail.com</strong></p>
            </div>
            
            <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 30px 0;">
            
            <p style="color: #999; font-size: 12px; text-align: center; margin: 0;">
              Email ini dikirim otomatis oleh sistem <strong>Bayar ke Renar</strong>.<br>
              Mohon tidak membalas email ini.
            </p>
          </div>
        </div>
      `,
      attachments: [
        {
          filename: `Invoice-${paymentData.orderId}.pdf`,
          path: pdfPath,
        },
      ],
    };

    const result = await sendEmail(mailOptions, "CUSTOMER");

    // Clean up PDF file
    try {
      if (fs.existsSync(pdfPath)) {
        fs.unlinkSync(pdfPath);
        console.log("🗑️ PDF file cleaned up:", pdfPath);
      }
    } catch (cleanupError) {
      console.error("⚠️ Error cleaning up PDF:", cleanupError);
    }

    return result;
  } catch (error) {
    console.error("❌ Error in sendInvoiceToCustomer:", error);
    return { success: false, error: error.message };
  }
}

// ========================================
// API ENDPOINTS
// ========================================

app.get("/", (req, res) => {
  res.sendFile(__dirname + "/public/index.html");
});

app.get("/api/payment-fees", (req, res) => {
  res.json({ success: true, fees: PAYMENT_FEES });
});

app.post("/api/calculate-fee", (req, res) => {
  try {
    const { amount, paymentMethod } = req.body;

    if (!amount) {
      return res.status(400).json({
        success: false,
        message: "Amount is required",
      });
    }

    const adminFee = calculateAdminFee(amount, paymentMethod);
    const total = amount + adminFee;
    const feeDetails = getFeeDetails(paymentMethod);

    res.json({
      success: true,
      subtotal: amount,
      adminFee: adminFee,
      total: total,
      feeDetails: feeDetails,
    });
  } catch (error) {
    console.error("Error calculating fee:", error);
    res.status(500).json({
      success: false,
      message: "Failed to calculate fee",
      error: error.message,
    });
  }
});

app.post("/api/create-transaction", async (req, res) => {
  try {
    const { orderId, amount, customerDetails, paymentMethod } = req.body;

    if (!orderId || !amount || !customerDetails) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields",
      });
    }

    const parameter = {
      transaction_details: {
        order_id: orderId,
        gross_amount: amount,
      },
      customer_details: {
        first_name: customerDetails.name,
        email: customerDetails.email,
        phone: customerDetails.phone,
      },
      credit_card: { secure: true },
    };

    if (paymentMethod && paymentMethod !== "default") {
      parameter.enabled_payments = [];
      const paymentTypeMapping = {
        bca: "bca_va",
        bni: "bni_va",
        bri: "bri_va",
        permata: "permata_va",
        cimb: "cimb_va",
        mandiri: "mandiri_bill",
        other_va: "other_va",
        gopay: "gopay",
        shopeepay: "shopeepay",
        qris: "other_qris",
        credit_card: "credit_card",
        indomaret: "indomaret",
        alfamart: "alfamart",
        akulaku: "akulaku",
        kredivo: "kredivo",
        bca_klikpay: "bca_klikpay",
        cimb_clicks: "cimb_clicks",
        danamon_online: "danamon_online",
        bri_epay: "bri_epay",
      };
      const midtransPaymentType = paymentTypeMapping[paymentMethod];
      if (midtransPaymentType) {
        parameter.enabled_payments.push(midtransPaymentType);
      }
    }

    const transaction = await snap.createTransaction(parameter);
    res.json({
      success: true,
      token: transaction.token,
      redirect_url: transaction.redirect_url,
    });
  } catch (error) {
    console.error("Error creating transaction:", error);
    res.status(500).json({
      success: false,
      message: "Failed to create transaction",
      error: error.message,
    });
  }
});

app.post("/api/check-status", async (req, res) => {
  try {
    const { orderId } = req.body;
    if (!orderId) {
      return res.status(400).json({
        success: false,
        message: "Order ID is required",
      });
    }
    const statusResponse = await snap.transaction.status(orderId);
    res.json({
      success: true,
      status: statusResponse.transaction_status,
      data: statusResponse,
    });
  } catch (error) {
    console.error("Error checking status:", error);
    res.status(500).json({
      success: false,
      message: "Failed to check transaction status",
      error: error.message,
    });
  }
});

app.post("/api/midtrans-notification", async (req, res) => {
  try {
    const notification = req.body;
    const statusResponse = await snap.transaction.notification(notification);
    const orderId = statusResponse.order_id;
    const transactionStatus = statusResponse.transaction_status;
    const fraudStatus = statusResponse.fraud_status;

    console.log(
      `Transaction notification: ${orderId} - Status: ${transactionStatus} - Fraud: ${fraudStatus}`
    );

    if (transactionStatus == "capture" && fraudStatus == "accept") {
      console.log(`Transaction ${orderId} captured and accepted`);
    } else if (transactionStatus == "settlement") {
      console.log(`Transaction ${orderId} settled`);
    } else if (["cancel", "deny", "expire"].includes(transactionStatus)) {
      console.log(`Transaction ${orderId} ${transactionStatus}`);
    } else if (transactionStatus == "pending") {
      console.log(`Transaction ${orderId} pending`);
    }

    res.status(200).json({ success: true });
  } catch (error) {
    console.error("Error handling notification:", error);
    res.status(500).json({
      success: false,
      message: "Failed to handle notification",
    });
  }
});

// ========================================
// IMPROVED INVOICE SENDING ENDPOINT
// ========================================

app.post("/api/send-invoice", async (req, res) => {
  const requestId = `REQ-${Date.now()}`;

  try {
    console.log("\n🚀 ========================================");
    console.log(`🚀 INVOICE REQUEST ${requestId}`);
    console.log("🚀 ========================================");

    const { paymentData } = req.body;

    // Validation
    if (!paymentData) {
      console.error("❌ No payment data provided");
      return res.status(400).json({
        success: false,
        message: "Payment data is required",
      });
    }

    if (!paymentData.orderId || !paymentData.email || !paymentData.name) {
      console.error("❌ Invalid payment data:", paymentData);
      return res.status(400).json({
        success: false,
        message: "Invalid payment data - missing required fields",
      });
    }

    console.log("📋 Payment Data:");
    console.log("   Order ID:", paymentData.orderId);
    console.log("   Customer:", paymentData.name);
    console.log("   Email:", paymentData.email);
    console.log("   Amount:", formatRupiah(paymentData.totalAmount));

    // Check email configuration before proceeding
    if (!emailConfigValid) {
      console.warn(
        "⚠️ Email configuration invalid, attempting revalidation..."
      );
      const isValid = await verifyEmailConfiguration();
      if (!isValid) {
        return res.status(500).json({
          success: false,
          message: "Email service is not configured properly",
          error: "Please check EMAIL_USER and EMAIL_PASSWORD in .env file",
        });
      }
    }

    console.log("✅ Validation passed, sending response to client...");

    // Send immediate response to client
    res.json({
      success: true,
      message: "Invoice sending process started",
      orderId: paymentData.orderId,
      requestId: requestId,
    });

    console.log("✅ Response sent to client");
    console.log("📧 Starting email sending process in background...\n");

    // Send emails in background with detailed error tracking
    const emailResults = {
      admin: { sent: false, error: null, duration: 0 },
      customer: { sent: false, error: null, duration: 0 },
    };

    // Send to Admin
    try {
      const adminResult = await sendInvoiceToAdmin(paymentData);
      emailResults.admin = adminResult;

      if (adminResult.success) {
        console.log(
          `✅ [${requestId}] Admin email sent successfully (${adminResult.duration}ms)`
        );
      } else {
        console.error(
          `❌ [${requestId}] Admin email failed:`,
          adminResult.error
        );
      }
    } catch (adminError) {
      console.error(`❌ [${requestId}] Admin email exception:`, adminError);
      emailResults.admin = {
        sent: false,
        error: adminError.message,
        duration: 0,
      };
    }

    // Send to Customer
    try {
      const customerResult = await sendInvoiceToCustomer(paymentData);
      emailResults.customer = customerResult;

      if (customerResult.success) {
        console.log(
          `✅ [${requestId}] Customer email sent successfully (${customerResult.duration}ms)`
        );
      } else {
        console.error(
          `❌ [${requestId}] Customer email failed:`,
          customerResult.error
        );
      }
    } catch (customerError) {
      console.error(
        `❌ [${requestId}] Customer email exception:`,
        customerError
      );
      emailResults.customer = {
        sent: false,
        error: customerError.message,
        duration: 0,
      };
    }

    // Final Summary
    console.log("\n📊 ========================================");
    console.log(`📊 EMAIL SUMMARY - ${requestId}`);
    console.log("📊 ========================================");
    console.log(
      `📧 Admin Email: ${emailResults.admin.sent ? "✅ SUCCESS" : "❌ FAILED"}`
    );
    if (!emailResults.admin.sent) {
      console.log(`   Error: ${emailResults.admin.error}`);
    }
    console.log(
      `📧 Customer Email: ${
        emailResults.customer.sent ? "✅ SUCCESS" : "❌ FAILED"
      }`
    );
    if (!emailResults.customer.sent) {
      console.log(`   Error: ${emailResults.customer.error}`);
    }
    console.log("📊 ========================================\n");
  } catch (error) {
    console.error(`❌ CRITICAL ERROR in /api/send-invoice [${requestId}]:`);
    console.error("Error name:", error.name);
    console.error("Error message:", error.message);
    console.error("Error stack:", error.stack);

    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: "Failed to process invoice request",
        error: error.message,
      });
    }
  }
});

app.get("/api/download-invoice/:orderId", async (req, res) => {
  try {
    const { orderId } = req.params;

    console.log(`📥 Download request for invoice: ${orderId}`);

    // Get payment data from query params
    const paymentData = {
      orderId: req.query.orderId,
      subtotal: parseInt(req.query.subtotal),
      adminFee: parseInt(req.query.adminFee),
      totalAmount: parseInt(req.query.totalAmount),
      name: req.query.name,
      email: req.query.email,
      phone: req.query.phone,
      perihal: req.query.perihal,
      paymentMethod: req.query.paymentMethod,
      feeDescription: req.query.feeDescription,
      date: req.query.date,
      time: req.query.time,
    };

    console.log("📋 Generating PDF for download...");
    const pdfPath = await createInvoicePDF(paymentData);

    // Send file to browser
    res.download(pdfPath, `Invoice-${orderId}.pdf`, (err) => {
      if (err) {
        console.error("Error sending file:", err);
      }
      // Clean up file after download
      try {
        if (fs.existsSync(pdfPath)) {
          fs.unlinkSync(pdfPath);
          console.log("🗑️ Temporary PDF cleaned up");
        }
      } catch (cleanupError) {
        console.error("Error cleaning up PDF:", cleanupError);
      }
    });
  } catch (error) {
    console.error("❌ Error downloading invoice:", error);
    res.status(500).json({
      success: false,
      message: "Failed to download invoice",
      error: error.message,
    });
  }
});

app.get("/api/config", (req, res) => {
  res.json({
    clientKey: process.env.MIDTRANS_CLIENT_KEY,
    isProduction: process.env.MIDTRANS_IS_PRODUCTION === "true",
  });
});

// ========================================
// EMAIL TESTING & DEBUGGING ENDPOINTS
// ========================================

app.get("/api/test-email", async (req, res) => {
  try {
    console.log("\n🧪 ========================================");
    console.log("🧪 EMAIL CONFIGURATION TEST");
    console.log("🧪 ========================================");

    console.log("📧 EMAIL_USER:", process.env.EMAIL_USER);
    console.log(
      "🔑 EMAIL_PASSWORD:",
      process.env.EMAIL_PASSWORD ? "***SET***" : "❌ NOT SET!"
    );

    if (!process.env.EMAIL_USER || !process.env.EMAIL_PASSWORD) {
      return res.status(500).json({
        success: false,
        message: "Email credentials not configured",
        details: {
          EMAIL_USER: process.env.EMAIL_USER ? "Set" : "NOT SET",
          EMAIL_PASSWORD: process.env.EMAIL_PASSWORD ? "Set" : "NOT SET",
        },
      });
    }

    // Verify connection
    console.log("🔍 Verifying SMTP connection...");
    await transporter.verify();
    console.log("✅ SMTP connection verified");

    // Send test email
    console.log("📧 Sending test email...");
    const mailOptions = {
      from: process.env.EMAIL_USER,
      to: "raynar0612abiyudiera@gmail.com",
      subject: "🧪 Test Email - Bayar ke Renar",
      html: `
        <div style="font-family: Arial, sans-serif; padding: 20px;">
          <h1 style="color: #3155E7;">✅ Test Email Berhasil!</h1>
          <p>Jika Anda menerima email ini, konfigurasi email Anda sudah benar.</p>
          <hr>
          <p><strong>Informasi:</strong></p>
          <ul>
            <li>Dari: ${process.env.EMAIL_USER}</li>
            <li>Waktu: ${new Date().toLocaleString("id-ID")}</li>
            <li>Server: ${
              process.env.MIDTRANS_IS_PRODUCTION === "true"
                ? "PRODUCTION"
                : "SANDBOX"
            }</li>
          </ul>
          <hr>
          <p style="color: #666; font-size: 12px;">Email ini dikirim otomatis untuk testing.</p>
        </div>
      `,
    };

    const info = await transporter.sendMail(mailOptions);

    console.log("✅ Test email sent successfully!");
    console.log("📧 Message ID:", info.messageId);
    console.log("🧪 ========================================\n");

    res.json({
      success: true,
      message: "Test email sent successfully!",
      messageId: info.messageId,
      response: info.response,
      config: {
        from: process.env.EMAIL_USER,
        to: "raynar0612abiyudiera@gmail.com",
        smtpVerified: true,
      },
    });
  } catch (error) {
    console.error("❌ Test email failed:");
    console.error("   Code:", error.code);
    console.error("   Message:", error.message);
    console.error("🧪 ========================================\n");

    res.status(500).json({
      success: false,
      message: "Test email failed",
      error: error.message,
      code: error.code,
      troubleshooting:
        {
          EAUTH:
            "Authentication failed - Use App Password instead of regular password",
          ECONNECTION:
            "Connection failed - Check internet or firewall settings",
          ETIMEDOUT: "Timeout - Check network connectivity",
        }[error.code] || "Unknown error",
    });
  }
});

// Email status endpoint
app.get("/api/email-status", (req, res) => {
  res.json({
    success: true,
    configured: emailConfigValid,
    transporter: transporter ? "Initialized" : "Not initialized",
    credentials: {
      EMAIL_USER: process.env.EMAIL_USER ? "Set" : "NOT SET",
      EMAIL_PASSWORD: process.env.EMAIL_PASSWORD ? "Set" : "NOT SET",
    },
  });
});

// ========================================
// START SERVER
// ========================================

app.listen(PORT, () => {
  console.log("\n🚀 ========================================");
  console.log("🚀 SERVER STARTED");
  console.log("🚀 ========================================");
  console.log(`🌐 Server: http://localhost:${PORT}`);
  console.log(
    `🏦 Midtrans: ${
      process.env.MIDTRANS_IS_PRODUCTION === "true" ? "PRODUCTION" : "SANDBOX"
    }`
  );
  console.log(
    `📧 Email: ${emailConfigValid ? "✅ CONFIGURED" : "❌ NOT CONFIGURED"}`
  );
  console.log("🚀 ========================================");
  console.log("\n📝 Quick Commands:");
  console.log(`   Test Email: http://localhost:${PORT}/api/test-email`);
  console.log(`   Email Status: http://localhost:${PORT}/api/email-status`);
  console.log("🚀 ========================================\n");
});
