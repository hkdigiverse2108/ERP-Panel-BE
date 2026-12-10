import mongoose from "mongoose";
import { baseSchemaFields, baseSchemaOptions } from "./base";
import { EXPENSE_TYPE, PAYMENT_MODE, PAYMENT_STATUS, POS_PAYMENT_TYPE, POS_VOUCHER_TYPE } from "../../common";

const posPaymentSchema = new mongoose.Schema(
  {
    paymentNo: { type: String },
    voucherType: { type: String, enum: Object.values(POS_VOUCHER_TYPE) },
    paymentType: { type: String, enum: Object.values(POS_PAYMENT_TYPE), default: POS_PAYMENT_TYPE.AGAINST_BILL },

    partyId: { type: mongoose.Schema.Types.ObjectId, ref: "contact" },
    posOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "pos-order" },
    posCashRegisterId: { type: mongoose.Schema.Types.ObjectId, ref: "pos-cash-register", default: null },
    // salesId: { type: mongoose.Schema.Types.ObjectId, ref: "pos-order" },
    paymentMode: { type: String, enum: Object.values(PAYMENT_MODE), default: PAYMENT_MODE.CASH },

    purchaseBillId: { type: mongoose.Schema.Types.ObjectId, ref: "supplier-bill" },
    posCreditNoteId: { type: mongoose.Schema.Types.ObjectId, ref: "pos-credit-note" },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "invoice" },
    salesOrderId: { type: mongoose.Schema.Types.ObjectId, ref: "sales-order" },
    salesCreditNoteId: { type: mongoose.Schema.Types.ObjectId, ref: "sales-credit-note" },
    bankId: { type: mongoose.Schema.Types.ObjectId, ref: "bank" },

    totalAmount: { type: Number, default: 0 },
    paidAmount: { type: Number, default: 0 },
    pendingAmount: { type: Number, default: 0 },
    kasar: { type: Number, default: 0 },
    taxId: { type: mongoose.Schema.Types.ObjectId, ref: "tax" },
    expenseType: { type: String, enum: Object.values(EXPENSE_TYPE), default: EXPENSE_TYPE.PRODUCT },
    discountAmount: { type: Number, default: 0 },
    amount: { type: Number },
    date: { type: Date },

    isNonGST: { type: Boolean, default: false },
    remark: { type: String },

    status: { type: String, enum: Object.values(PAYMENT_STATUS), default: PAYMENT_STATUS.CLEARED },
    ...baseSchemaFields,
  },
  baseSchemaOptions,
);

export const PosPaymentModel = mongoose.model("pos-payment", posPaymentSchema);
