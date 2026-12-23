/* =====================================================================
   ProdXStore Admin — configuration
   ---------------------------------------------------------------------
   The ONLY file you edit. index.html reads everything from here.
   One admin for every product sold through pay.prodxstore.com.

   SAFE here: Supabase URL + publishable key (public by design; your
   Row Level Security with is_admin() protects the data).
   NEVER here: Razorpay key SECRET, Supabase service_role key, Meta
   access tokens, email passwords → Supabase secrets / Vercel env vars.
   ===================================================================== */

window.PXS_CONFIG = {

  /* "demo" = sample data, no login, nothing saved (try the design).
     "live" = real data from Supabase, admin sign-in required.     */
  mode: "live",

  brand: {
    name: "ProdXStore",
    initials: "PX",
    adminDomain: "admin.prodxstore.com",
    storeUrl: "https://prodxstore.com",
    checkoutUrl: "https://pay.prodxstore.com",
    checkoutPath: "/checkout/{slug}",      // product buy link = checkoutUrl + this
    supportEmail: "prodxstoresupport@gmail.com",
    accent: "#BE185D"
  },

  locale: {
    timezone: "Asia/Kolkata",
    currency: "INR",
    currencyLocale: "en-IN",
    moneyDivisor: 100                      // tables store paise → ÷ 100
  },

  supabase: {
    url: "https://xjqbhktzhhivbpgnqwgm.supabase.co",
    publishableKey: "sb_publishable_rTmxuh-mF0wnGzqOV2VEQA_3zYCZMc_"
  },

  auth: {
    method: "google",                      // "google" | "password" | "magic_link"
    adminCheckRpc: "is_admin"              // SQL function is_admin(_user_id); "" to skip
  },

  /* Turn whole sections on/off. */
  sections: {
    dashboard: true, sales: true, orders: true, tracking: true, products: true,
    customers: true, ads: true, reviews: true, messages: true, subscribers: true,
    offer: true, settings: true
  },

  /* Only rows with this payment_env are shown (your RLS also enforces it). */
  paymentEnv: { column: "payment_env", value: "live" },

  /* Table + column names. Renamed a column in Supabase? Change it here. */
  tables: {
    transactions: {
      name: "pxs_transactions",
      columns: {
        id: "id", invoice: "invoice_no", orderId: "order_id", productId: "product_id",
        product: "product_name", kind: "kind", customer: "customer_name", email: "email",
        phone: "phone", amount: "amount_paise", currency: "currency", gateway: "gateway",
        gatewayOrderId: "razorpay_order_id", gatewayPaymentId: "razorpay_payment_id",
        method: "method", status: "status", fee: "fee_paise", tax: "tax_paise",
        raw: "raw", paidAt: "paid_at", createdAt: "created_at"
      }
    },
    orders: {
      name: "pxs_orders",
      columns: {
        id: "id", orderNo: "order_no", productId: "product_id", product: "product_name",
        customer: "customer_name", email: "email", phone: "phone", plan: "payment_plan",
        total: "total_paise", paid: "paid_paise", status: "status",
        emailStatus: "email_status", emailSentAt: "email_sent_at", emailError: "email_error",
        createdAt: "created_at"
      }
    },
    downloads: {
      name: "pxs_downloads",
      columns: {
        id: "id", orderId: "order_id", productId: "product_id", max: "max_downloads",
        count: "download_count", expiresAt: "expires_at", lastAt: "last_downloaded_at", createdAt: "created_at"
      }
    },
    /* One row per product in an order (main product + optional add-on). Live rows only (RLS). */
    orderItems: {
      name: "pxs_order_items",
      columns: {
        id: "id", orderId: "order_id", productId: "product_id", kind: "kind", product: "product_name",
        price: "price_paise", status: "status", refundedAt: "refunded_at",
        fulfillment: "fulfillment_status", fulfillmentError: "fulfillment_error", fulfilledAt: "fulfilled_at",
        attempts: "delivery_attempts", createdAt: "created_at"
      }
    },
    /* Razorpay refunds on add-on orders: outcome full / item / review. */
    refunds: {
      name: "pxs_refunds",
      columns: {
        id: "id", refundId: "razorpay_refund_id", paymentId: "razorpay_payment_id", orderId: "order_id",
        amount: "amount_paise", outcome: "outcome", itemId: "item_id", createdAt: "created_at"
      }
    },
    products: {
      name: "pxs_products",
      imageBucket: "pxs-product-images",
      categories: ["Creator Tools", "AI Software", "AI Prompts", "Marketing", "Kids Learning"]
    },
    reviews:     { name: "pxs_reviews", adminListRpc: "pxs_admin_reviews", statuses: ["pending", "approved", "rejected", "hidden"] },
    messages:    { name: "pxs_messages" },
    subscribers: { name: "pxs_subscribers" },
    settings:    { name: "pxs_settings", offerKey: "offer_banner" }
  },

  /* Your raw status / kind values → what the admin shows. */
  statusMap: {
    transactions: {
      success: "paid", captured: "paid", paid: "paid",
      failed: "failed", refunded: "refunded", partial_refund: "refunded",
      created: "pending", pending: "pending"
    },
    orders: {
      paid: "paid", completed: "paid", pending: "pending", partial: "part_paid",
      deposit_paid: "part_paid", failed: "failed", refunded: "refunded", cancelled: "failed"
    }
  },
  kindLabels: { full: "Full", deposit: "Deposit", balance: "Balance", imported: "Imported", bump: "Order bump" },
  bumpKinds: ["bump", "order_bump", "upsell"],
  bumpProductNames: ["Claude Media Buyer Pack"],

  /* Printed on invoices. Leave gstin "" if not registered. */
  invoice: {
    businessName: "ProdXStore",
    address: "India",
    gstin: "",
    footer: "Digital product — delivered instantly by email. Thank you for your purchase!"
  },

  /* Traffic source shown on every sale ("Tracking"), and used for Meta matching.
     Your checkout writes Razorpay notes; add utm_source there (SETUP.md step 6). */
  tracking: {
    sourceColumn: "raw",
    sourcePath: ["notes", "utm_source"],
    campaignPath: ["notes", "utm_campaign"]
  },

  /* Meta Ads: real vs reported. */
  meta: {
    enabled: true,
    spendSource: "config",                 // "config" (type numbers below) or "table"
    spendTable: "pxs_ad_spend",            // date, spend_paise, reported_purchases
    entries: [
      // { date: "2026-12-09", spend: 1180, reported: 9 }    // spend in rupees
    ],
    matchSources: ["facebook", "fb", "instagram", "ig", "meta"]
  },

  /* Server actions. Buttons stay off while "". */
  actions: {
    refundEndpoint: "",                    // https://xjqbhktzhhivbpgnqwgm.supabase.co/functions/v1/pxs-refund
    resendEmailEndpoint: ""
  },

  ui: {
    defaultRange: "today",                 // today | 7d | 30d | all
    rowsLimit: 2000,
    refreshSeconds: 120,                   // 0 = off
    showFailedPayments: true
  }
};
