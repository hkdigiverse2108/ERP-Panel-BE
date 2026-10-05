import { CANCELLED } from "dns";

export const LOGIN_SOURCES = {
  SUPER_ADMIN_PANEL: "super-admin-panel",
  ADMIN_PANEL: "admin-panel",
  WEBSITE: "website",
} as const;

export const USER_ROLES = {
  SUPER_ADMIN: "super-admin",
  ADMIN: "admin",
  USER: "user",
} as const;

export const USER_TYPES = {
  USER: "user",
  EMPLOYEE: "employee",
  SUPER_ADMIN: "super-admin",
  ADMIN: "admin",
} as const;

export const PRODUCT_TYPE = {
  FINISHED: "finished",
  RAW_MATERIAL: "raw_material",
  SEMI_FINISHED: "semi_finished",
  SERVICE: "service",
  NON_INVENTORY: "non_inventory",
} as const;

export const RECIPE_TYPE = {
  ASSEMBLE: "assemble",
  UNASSEMBLE: "unassemble",
} as const;

export const PRODUCT_STATUS = {
  ACTIVE: "active",
  INACTIVE: "inactive",
  DISCONTINUED: "discontinued",
} as const;

export const PRODUCT_REQUEST_STATUS = {
  ACTIVE: "accepted",
  REJECTED: "rejected",
  PENDING: "pending",
} as const;

export const APPROVAL_STATUS = {
  PENDING: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
} as const;

export const PAYMENT_MODE = {
  CASH: "cash",
  CARD: "card",
  UPI: "upi",
  BANK: "bank",
  CHEQUE: "cheque",
} as const;

export const CONTACT_TYPE = {
  CUSTOMER: "customer",
  SUPPLIER: "supplier",
  TRANSPORTER: "transporter",
  BOTH: "both",
} as const;

export const CUSTOMER_TYPE = {
  RETAILER: "retailer",
  WHOLESALER: "wholesaler",
  MERCHANT: "merchant",
  OTHER: "other",
} as const;

export const SUPPLIER_TYPE = {
  MANUFACTURER: "manufacturer",
  STOCKIEST: "stockiest",
  TRADER: "trader",
  OTHER: "other",
} as const;

export const CONTACT_STATUS = {
  ACTIVE: "active",
  INACTIVE: "inactive",
} as const;

export const COUPON_DISCOUNT_TYPE = {
  PERCENTAGE: "percentage",
  FLAT: "flat",
} as const;

export const COUPON_STATUS = {
  ACTIVE: "active",
  INACTIVE: "inactive",
  EXPIRED: "expired",
} as const;

export const VALUE_TYPE = {
  PERCENTAGE: "percentage",
  FLAT: "flat",
} as const;

export const DISCOUNT_STATUS = {
  ACTIVE: "active",
  INACTIVE: "inactive",
} as const;

export const DISCOUNT_MODE = {
  NORMAL: "normal",
  RANGE_WISE: "range_wise",
  BUY_X_GET_Y: "buy_x_get_y",
  PRODUCT_AT_FIX_AMOUNT: "product_at_fix_amount",
} as const;

export const DISCOUNT_APPLICABLE = {
  PRODUCT_WISE: "product_wise",
  ENTIRE_BILL: "entire_bill",
} as const;

export const DISCOUNT_APPLIES_TO = {
  SPECIFIC_CATEGORY: "specific_category",
  SPECIFIC_BRAND: "specific_brand",
  SPECIFIC_PRODUCTS: "specific_products",
} as const;

export const MINIMUM_REQUIREMENT = {
  NONE: "none",
  MIN_PURCHASE_AMOUNT: "min_purchase_amount",
  MIN_QUANTITY: "min_quantity",
} as const;

export const EMPLOYEE_STATUS = {
  ACTIVE: "active",
  INACTIVE: "inactive",
} as const;

export const INVOICE_PAYMENT_STATUS = {
  PAID: "paid",
  UNPAID: "unpaid",
  PARTIAL: "partial",
} as const;

export const LOYALTY_STATUS = {
  ACTIVE: "active",
  INACTIVE: "inactive",
} as const;

export const LOYALTY_TYPE = {
  DISCOUNT: "discount",
  FREE_PRODUCT: "free_product",
} as const;

export const PRODUCT_EXPIRY_TYPE = {
  MFG: "MFG",
  EXPIRY: "expiry",
} as const;

export const SUPPLIER_PAYMENT_STATUS = {
  PAID: "paid",
  UNPAID: "unpaid",
  PARTIAL: "partial",
} as const;

export const VOUCHAR_TYPE = {
  JOURNAL: "journal",
  PAYMENT: "payment",
  RECEIPT: "receipt",
  EXPENSE: "expense",
  CONTRA: "contra",
} as const;

export const INVOICE_STATUS = {
  INVOICED: "invoiced",
  DELIVERY_CHALLAN_CREATED: "delivery_challan_created",
  CANCELLED: "cancelled",
} as const;

export const SUPPLIER_BILL_STATUS = {
  ACTIVE: "active",
  DRAFT: "draft",
  CANCELLED: "cancelled",
} as const;

export const LOCATION_TYPE = {
  COUNTRY: "country",
  STATE: "state",
  CITY: "city",
} as const;

export const TAX_TYPE = {
  DEFAULT: "default",
  TAX_INCLUSIVE: "tax_inclusive",
  TAX_EXCLUSIVE: "tax_exclusive",
  OUT_OF_SCOPE: "out_of_scope",
} as const;

export const ORDER_STATUS = {
  IN_PROGRESS: "in_progress",
  DELIVERED: "delivered",
  PARTIALLY_DELIVERED: "partially_delivered",
  EXCEED: "exceed",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
} as const;

export const ADDITIONAL_CHARGE_TYPE = {
  PURCHASE: "purchase",
  SALE: "sales",
} as const;

export const CONSUMPTION_TYPE = {
  EXPIRED: "expired",
  SAMPLE: "sample",
  PRODUCTION: "production",
  SCRAP_WASTAGE: "scrap_wastage",
  STOCK_TRANSFER_LOSS: "stock_transfer_loss",
} as const;

export const POS_PAYMENT_METHOD = {
  CASH: "cash",
  CARD: "card",
  UPI: "upi",
  WALLET: "wallet",
  MULTIPAY: "multipay",
  PAY_LATER: "pay_later",
} as const;

export const POS_PAYMENT_STATUS = {
  PAID: "paid",
  UNPAID: "unpaid",
  PARTIAL: "partial",
} as const;

export const POS_ORDER_STATUS = {
  PENDING: "pending",
  COMPLETED: "completed",
  HOLD: "hold",
  CANCELLED: "cancelled",
  PARTIALLY_RETURNED: "partially_returned",
  RETURNED: "returned",
} as const;

export const POS_ORDER_TYPE = {
  WALK_IN: "walk_in",
  DELIVERY: "delivery",
  DINE_IN: "dine_in",
  TAKEAWAY: "takeaway",
} as const;

export const KOT_STATUS = {
  PENDING: "pending",
  PREPARING: "preparing",
  READY: "ready",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
} as const;

export const PAY_LATER_STATUS = {
  OPEN: "open",
  PARTIAL: "partial",
  SETTLED: "settled",
} as const;

export const POS_VOUCHER_TYPE = {
  SALES: "sales",
  PURCHASE: "purchase",
  EXPENSE: "expense",
} as const;

export const POS_PAYMENT_TYPE = {
  AGAINST_BILL: "against_bill",
  ADVANCE: "advance",
} as const;

export const EXPENSE_TYPE = {
  PRODUCT: "product",
  SERVICE: "service",
} as const;

export const POS_RECEIPT_TYPE = {
  AGAINST_BILL: "against_bill",
  ADVANCE: "advance",
} as const;

export const RETURN_POS_ORDER_TYPE = {
  REFUND: "refund",
  SALES_RETURN: "sales_return",
} as const;

export const LOYALTY_REDEMPTION_TYPE = {
  SINGLE: "single",
  MULTIPLE: "multiple",
} as const;

export const CASH_CONTROL_TYPE = {
  OPENING: "opening",
  ADD: "add",
  CLOSE: "close",
} as const;

export const REDEEM_CREDIT_TYPE = {
  CREDIT_NOTE: "credit_note",
  ADVANCE_PAYMENT: "advance_payment",
} as const;

export const REDEEM_CREDIT_MODEL = {
  CREDIT_NOTE: "pos-credit-note",
  ADVANCE_PAYMENT: "pos-payment",
} as const;

export const CASH_REGISTER_STATUS = {
  OPEN: "open",
  CLOSED: "closed",
} as const;

export const POS_CREDIT_NOTE_STATUS = {
  USED: "used",
  AVAILABLE: "available",
} as const;

export const JOURNAL_VOUCHER_STATUS = {
  DRAFT: "draft",
  POSTED: "posted",
} as const;

export const CUSTOMER_CATEGORY_ENUM = {
  VIP: "VIP_Customer",
  REGULAR: "Regular_Customer",
  RISK: "Risk_Customer",
  LOST: "Lost_Customer",
} as const;

export const BANK_TRANSACTION_TYPE = {
  DEPOSIT: "deposit",
  WITHDRAWAL: "withdrawal",
  TRANSFER: "transfer",
} as const;

export const DELIVERY_CHALLAN_STATUS = {
  INVOICE_CREATED: "invoice_created",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
} as const;

export const SHIPPING_TYPE = {
  DELIVERY: "delivery",
  PICKUP: "pickup",
} as const;

export const ESTIMATE_STATUS = {
  PENDING: "pending",
  ORDER_CREATED: "order-created",
  INVOICE_CREATED: "invoice-created",
} as const;

// export const PAYMENT_TERMS_ENUM = {
//   SEVEN_DAYS: "7_days",
//   FIFTEEN_DAYS: "15_days",
//   THIRTY_DAYS: "30_days",
//   SIXTY_DAYS: "60_days",
//   NINETY_DAYS: "90_days",
// } as const;

export const SALES_ORDER_STATUS = {
  PENDING: "pending",
  INVOICE_CREATED: "invoice_created",
  PARTIAL_INVOICE_CREATED: "partial_invoice_created",
  DELIVERY_CHALLAN_CREATED: "delivery_challan_created",
  PARTIAL_DELIVERY_CHALLAN_CREATED: "partial_delivery_challan_created",
  PARTIALLY_CANCELLED: "partially_cancelled",
  CANCELLED: "cancelled",
} as const;

export const INVOICE_CREATED_FROM = {
  SALES_ORDER: "sales-order",
  DELIVERY_CHALLAN: "delivery-challan",
} as const;

export const PAY_TYPE = {
  CASH: "cash",
  BANK: "bank",
} as const;

export const PURCHASE_DEBIT_NOTE_STATUS = {
  OPEN: "open",
  PAID: "paid",
  DUE: "due",
} as const;

export const SALES_CREDIT_NOTE_PRODUCT_TYPE = {
  EXPIRY: "expiry",
  ALL: "all",
} as const;

export const PAYMENT_STATUS = {
  CLEARED: "cleared",
  UNCLEAR: "unclear",
} as const;

export const ADJUSTMENT_TYPE = {
  PAYIN: "payin",
  RECEIVER: "receiver",
} as const;

export const EXPENSEDATA_TYPE = {
  INCOME: "income",
  EXPENSE: "expense",
} as const;

export const PREFIX_MODULES = {
  INVOICE: "Invoice",
  PURCHASE_ORDER: "Purchase_Order",
  SALES_ORDER: "Sales_Order",
  ESTIMATE: "Estimate",
  DELIVERY_CHALLAN: "Delivery_Challan",
  PURCHASE_DEBIT_NOTE: "Purchase_Debit_Note",
  SALES_CREDIT_NOTE: "Sales_Credit_Note",
  POS_ORDER: "POS_Order",
  POS_CREDIT_NOTE: "POS_Credit_Note",
  RECEIPT: "Receipt",
  PAYMENT: "Payment",
  EXPENSE: "Expense",
  JOURNAL_VOUCHER: "Journal_Voucher",
  CONTRA_VOUCHER: "Contra_Voucher",
  SUPPLIER_BILL: "Supplier_Bill",
  SUPPLIER_BILL_REFERENCE: "Supplier_Bill_Reference",
  MATERIAL_CONSUMPTION: "Material_Consumption",
  STOCK_VERIFICATION: "Stock_Verification",
  STOCK: "Stock",
  RETURN_POS_ORDER: "Return_POS_Order",
  RECIPE: "Recipe",
  POS_PAYMENT: "POS_Payment",
  POS_CASH_REGISTER: "POS_Cash_Register",
  DEBIT_NOTE: "Debit_Note",
  CREDIT_NOTE: "Credit_Note",
  BANK_TRANSACTION: "Bank_Transaction",
  STOCK_TRANSFER: "Stock_Transfer",
  BILL_OF_LIVE_PRODUCT: "Bill_Of_Live_Product",
} as const;

export const STOCK_TRANSFER_STATUS = {
  PENDING: "pending",
  APPROVED: "approved",
  PARTIALLY_APPROVED: "partially_approved",
  DISPATCHED: "dispatched",
  REJECTED: "rejected",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
} as const;

export const BARCODE_TYPE = {
  EAN_13: "EAN_13",
  EAN_8: "EAN_8",
  UPC_A: "UPC_A",
  UPC_E: "UPC_E",
  QR_CODE: "QR_CODE",
  CODE_128: "CODE_128",
  CUSTOM: "CUSTOM",
} as const;

export const MESSENGER_TEMPLATE_CATEGORY = {
  UTILITY: "UTILITY",
  MARKETING: "MARKETING",
} as const;

export const MESSENGER_TEMPLATE_STATUS = {
  PENDING: "PENDING",
  APPROVED: "APPROVED",
  REJECTED: "REJECTED",
  DELETED: "DELETED",
} as const;

export const MESSENGER_LOG_STATUS = {
  QUEUED: "QUEUED",
  SENT: "SENT",
  FAILED: "FAILED",
  DELIVERED: "DELIVERED",
  READ: "READ",
} as const;

export const MESSENGER_TRIGGER_EVENT = {
  POS_ORDER_CREATED: "POS_ORDER_CREATED",
  INVOICE_CREATED: "INVOICE_CREATED",
  DELIVERY_CHALLAN_CREATED: "DELIVERY_CHALLAN_CREATED",
  MANUAL: "MANUAL",
} as const;

export const MESSENGER_TEMPLATE_HEADER_FORMAT = {
  NONE: "NONE",
  TEXT: "TEXT",
  IMAGE: "IMAGE",
} as const;

export const MESSENGER_BUTTON_TYPE = {
  QUICK_REPLY: "quick_reply",
  URL: "url",
  PHONE_NUMBER: "phone_number",
} as const;

