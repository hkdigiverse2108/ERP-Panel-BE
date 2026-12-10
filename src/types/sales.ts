import { Schema } from "mongoose";
import { IBase } from "./base";

export interface ISalesDocument extends IBase {
  documentNo: string;
  date: Date;
  dueDate?: Date;
  customerId: Schema.Types.ObjectId;
  salesManId?: Schema.Types.ObjectId;
  items: any[];

  transactionSummary: any;
  additionalCharges: any;

  notes?: string;
  termsAndConditionIds?: Schema.Types.ObjectId[];
  status: string;
  reverseCharge: boolean;
  paymentTermsId?: Schema.Types.ObjectId;
  taxType?: string;
  sez?: string;
  placeOfSupply?: string;
  billingAddress?: Schema.Types.ObjectId;
  shippingAddress?: Schema.Types.ObjectId;
  shippingDetails?: any;
}

export interface IEstimate extends ISalesDocument {
  estimateNo: string;
}
export interface ISalesOrder extends ISalesDocument {
  salesOrderNo: string;
  selectedEstimateId?: Schema.Types.ObjectId;
  advanceAmount?: number;
  paidAmount?: number;
  balanceAmount?: number;
  paymentStatus?: string;
  paymentMode?: string;
  bankId?: Schema.Types.ObjectId;
}
