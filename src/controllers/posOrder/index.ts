import { apiResponse, HTTP_STATUS, PAY_LATER_STATUS, PAYMENT_MODE, POS_ORDER_STATUS, POS_PAYMENT_STATUS, POS_PAYMENT_TYPE, POS_VOUCHER_TYPE, REDEEM_CREDIT_TYPE, REDEEM_CREDIT_MODEL, CASH_REGISTER_STATUS, PREFIX_MODULES, KOT_STATUS } from "../../common";
import { contactModel, productModel, taxModel, branchModel, PosOrderModel, additionalChargeModel, PosPaymentModel, userModel, stockModel, couponModel, loyaltyPointsModel, returnPosOrderModel, PosCashRegisterModel, posCreditNoteModel, discountModel, FestivalEventModel, moduleModel, permissionModel } from "../../database";
import {
  ensurePresetFestivalsExist,
  PRESET_FESTIVAL_METADATA,
  getOrCreateFestivalEvent,
  getDynamicRollingYears,
} from "./festivalHelper";
import { applyDateFilter, checkBranch, checkCompany, checkIdExist, checkStockQty, countData, createOne, deductStock, getAndIncrementPrefix, getDataWithSorting, getFirstMatch, handleIncludeId, incrementStock, reqInfo, responseMessage, updateData } from "../../helper";
import { addPosOrderSchema, deletePosOrderSchema, editPosOrderSchema, getPosOrderSchema, releasePosOrderSchema, getCustomerPosDetailsSchema, updateKotStatusSchema, updateKotItemStatusSchema } from "../../validation";
import { applyCoupon, applyLoyalty, applyPosDiscount, applyRedeemCredit, revertCoupon, revertDiscount, revertLoyalty, revertRedeemCredit } from "./helper";

const ObjectId = require("mongoose").Types.ObjectId;

export const addPosOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;

    const { error, value } = addPosOrderSchema.validate(req.body);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    value.companyId = await checkCompany(user, value);
    value.branchId = await checkBranch(user, value);

    if (!value.companyId) return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, responseMessage?.fieldIsRequired("Company Id"), {}, {}));
    if (!value.branchId) return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, responseMessage?.fieldIsRequired("Branch Id"), {}, {}));

    if (value.branchId && !(await checkIdExist(branchModel, value.branchId, "Branch", res))) return;
    if (value.salesManId && !(await checkIdExist(userModel, value.salesManId, "Sales Man", res))) return;
    if (value.couponId && !(await checkIdExist(couponModel, value.couponId, "Coupon", res))) return;
    if (value.discountId && !(await checkIdExist(discountModel, value.discountId, "Discount", res))) return;

    // Get customer name if customer provided
    if (value.customerId) {
      const customer = await getFirstMatch(contactModel, { _id: value.customerId, isDeleted: false }, {}, {});
      if (customer) {
        value.customerName = customer.companyName || `${customer.firstName} ${customer.lastName || ""}`.trim();
      }
    }

    // Validate products exist
    for (const item of value.items) {
      if (!(await checkIdExist(productModel, item?.productId, "Product", res))) return;
      if (!(await checkIdExist(taxModel, item.taxId, "Tax", res))) return;
    }

    // Check stock qty
    if (!(await checkStockQty(value.items, value.branchId, res))) return;

    for (const item of value.additionalCharges) {
      if (!(await checkIdExist(additionalChargeModel, item?.chargeId, "Additional Charge", res))) return;
      if (!(await checkIdExist(taxModel, item.taxId, "Tax", res))) return;
    }

    // --- Link Open Cash Register ---
    const openRegister = await getFirstMatch(
      PosCashRegisterModel,
      {
        branchId: value.branchId,
        status: CASH_REGISTER_STATUS.OPEN,
        isDeleted: false,
      },
      {},
      {},
    );

    if (!openRegister) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "No open cash register found. Please open a cash register before creating a POS order.", {}, {}));
    }
    value.posCashRegisterId = openRegister._id;
    // -------------------------------

    value.orderNo = await getAndIncrementPrefix({
      branchId: value.branchId,
      companyId: value.companyId,
      prefixType: PREFIX_MODULES.POS_ORDER,
      model: PosOrderModel,
      fieldName: "orderNo",
    });

    // Check if user / company has KOT module access before generating token
    let hasKotAccess = false;
    const kotModule = await moduleModel.findOne({
      tabName: { $regex: /^kot$/i },
      isDeleted: false,
    });
    if (kotModule && user?._id) {
      const perm = await permissionModel.findOne({
        userId: user._id,
        moduleId: kotModule._id,
        isDeleted: false,
        isActive: true,
      });
      if (perm && (perm.view || perm.add)) {
        hasKotAccess = true;
      }
    }

    // Auto-generate daily token number for the branch ONLY IF KOT access exists or token was explicitly passed
    if (hasKotAccess || value.tokenNumber) {
      if (!value.tokenNumber) {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        const todayEnd = new Date();
        todayEnd.setHours(23, 59, 59, 999);

        const lastOrderToday = await PosOrderModel.findOne({
          branchId: value.branchId,
          isDeleted: false,
          createdAt: { $gte: todayStart, $lte: todayEnd },
          tokenNumber: { $gt: 0 },
        })
          .sort({ tokenNumber: -1 })
          .select("tokenNumber")
          .lean();

        value.tokenNumber = ((lastOrderToday as any)?.tokenNumber || 0) + 1;
      }

      if (!value.kotStatus) {
        value.kotStatus = KOT_STATUS.PENDING;
      }
    } else {
      value.tokenNumber = 0;
      value.kotStatus = null;
    }

    // Set hold date if status is hold
    if (value.status === POS_ORDER_STATUS.HOLD) {
      value.holdDate = new Date();
    }

    value.createdBy = user?._id || null;
    value.updatedBy = user?._id || null;

    // Calculate paid amount from multiple payments if provided
    if (value?.multiplePayments && value?.multiplePayments?.length > 0) {
      value.paidAmount = value.multiplePayments.reduce((acc, curr) => acc + (curr.amount || 0), 0);
    }

    if (value.redeemCreditId && value.redeemCreditAmount > 0) {
      const redeemResponse = await applyRedeemCredit(value.redeemCreditId, value.redeemCreditType, value.redeemCreditAmount, value.customerId);
      if (redeemResponse !== "Redeem credit applied successfully") {
        return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, redeemResponse, {}, {}));
      }

      // Map to model name for refPath
      if (value.redeemCreditType === REDEEM_CREDIT_TYPE.CREDIT_NOTE) value.redeemCreditType = REDEEM_CREDIT_MODEL.CREDIT_NOTE;
      else if (value.redeemCreditType === REDEEM_CREDIT_TYPE.ADVANCE_PAYMENT) value.redeemCreditType = REDEEM_CREDIT_MODEL.ADVANCE_PAYMENT;
    }

    // Set payment status based on paid amount
    const totalAmount = value?.totalAmount;
    const paidAmount = value?.paidAmount || 0;
    const dueAmount = Math.max(0, totalAmount - paidAmount);

    value.dueAmount = dueAmount;

    if (paidAmount >= totalAmount) {
      value.paymentStatus = POS_PAYMENT_STATUS.PAID;
      value.status = POS_ORDER_STATUS.COMPLETED;
      if (totalAmount === 0 && req.body.status === POS_ORDER_STATUS.HOLD) {
        value.status = POS_ORDER_STATUS.HOLD;
      }
    } else if (paidAmount > 0 && paidAmount < totalAmount) {
      value.paymentStatus = POS_PAYMENT_STATUS.PARTIAL;
    } else {
      value.paymentStatus = POS_PAYMENT_STATUS.UNPAID;
    }

    // Handle Pay Later status
    if (dueAmount > 0) {
      value.payLater = value.payLater || {};
      value.payLater.status = paidAmount > 0 ? PAY_LATER_STATUS.PARTIAL : PAY_LATER_STATUS.OPEN;
    } else {
      if (value.payLater) {
        value.payLater.status = PAY_LATER_STATUS.SETTLED;
        value.payLater.settledDate = new Date();
      }
    }

    if (value.couponId) {
      const couponResponse = await applyCoupon(value.couponId, value.customerId, value.totalAmount);
      if (couponResponse !== "Coupon applied successfully") {
        return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, couponResponse, {}, {}));
      }
    }

    if (value.discountId) {
      const discountResponse = await applyPosDiscount(value.discountId, value.customerId);

      if (discountResponse !== "Discount applied successfully") {
        return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, discountResponse, {}, {}));
      }
    }

    if (value.loyaltyId) {
      const loyaltyResponse = await applyLoyalty(value.loyaltyId, value.customerId, Number(value.totalMrp));
      if (loyaltyResponse !== "Loyalty redeemed successfully") {
        return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, loyaltyResponse, {}, {}));
      }
    }

    const response = await createOne(PosOrderModel, value);

    if (!response) {
      return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, responseMessage?.addDataError, {}, {}));
    }

    // --- Stock Management Logic ---
    if (response.status !== POS_ORDER_STATUS.CANCELLED) {
      for (const item of response.items) {
        let deductFromParent = false;
        let parentStockRatio = 1;
        if (item.variantId) {
          deductFromParent = true;
          const product = await productModel.findById(item.productId).lean();
          if (product && product.variants) {
            const variant = product.variants.find((v: any) => v._id.toString() === item.variantId.toString()) as any;
            if (variant) {
              parentStockRatio = variant.packQty || 1;
            }
          }
        }

        const stockMatchCriteria: any = {
          productId: item.productId,
          branchId: response.branchId,
          isDeleted: false,
        };
        if (deductFromParent) {
          stockMatchCriteria.variantId = { $exists: false };
        } else if (item.variantId) {
          stockMatchCriteria.variantId = item.variantId;
        } else {
          stockMatchCriteria.variantId = { $exists: false };
        }

        await deductStock(
          stockMatchCriteria,
          item.qty * parentStockRatio
        );
      }
    }
    // -------------------------------
    // --- Link Credit Note to Order ---
    if (response && value.redeemCreditId && value.redeemCreditType === REDEEM_CREDIT_MODEL.CREDIT_NOTE) {
      await posCreditNoteModel.updateOne({ _id: value.redeemCreditId }, { $addToSet: { usedOnOrderIds: response._id } });
    }
    // ---------------------------------

    // --- Loyalty Points Logic ---
    if (response.status !== POS_ORDER_STATUS.CANCELLED && response.customerId) {
      const loyaltyConfig = await getFirstMatch(loyaltyPointsModel, { companyId: response.companyId }, {}, {});
      if (loyaltyConfig && loyaltyConfig.amount > 0 && loyaltyConfig.points > 0) {
        const pointsToEarn = Math.floor(response.totalAmount / loyaltyConfig.amount) * loyaltyConfig.points;
        if (pointsToEarn > 0) {
          await contactModel.findByIdAndUpdate(response.customerId, {
            $inc: { loyaltyPoints: pointsToEarn },
          });
        }
      }
    }

    // Add payment entry (multiple entries if multiplePayments provided)
    if (value.multiplePayments && value.multiplePayments.length > 0) {
      for (const payment of value.multiplePayments) {
        if (payment.amount > 0) {
          const paymentData = {
            companyId: response.companyId,
            branchId: response.branchId,
            posOrderId: response._id,
            posCashRegisterId: response.posCashRegisterId,
            partyId: response.customerId,
            amount: payment.amount,
            paymentMode: payment.method,
            voucherType: POS_VOUCHER_TYPE.SALES,
            paymentType: POS_PAYMENT_TYPE.AGAINST_BILL,
            paymentNo: await getAndIncrementPrefix({
              branchId: response.branchId,
              companyId: response.companyId,
              prefixType: PREFIX_MODULES.RECEIPT,
              model: PosPaymentModel,
              fieldName: "paymentNo",
            }),
            createdBy: user?._id || null,
            updatedBy: user?._id || null,
          };
          await createOne(PosPaymentModel, paymentData);
        }
      }
    } else {
      const otherPaidAmount = (response.paidAmount || 0) - (value.redeemCreditAmount || 0);
      if (otherPaidAmount > 0) {
        const paymentData = {
          companyId: response.companyId,
          branchId: response.branchId,
          posOrderId: response._id,
          posCashRegisterId: response.posCashRegisterId,
          partyId: response.customerId,
          amount: otherPaidAmount,
          paymentMode: value.paymentMethod || PAYMENT_MODE.CASH,
          voucherType: POS_VOUCHER_TYPE.SALES,
          paymentType: POS_PAYMENT_TYPE.AGAINST_BILL,
          paymentNo: await getAndIncrementPrefix({
            branchId: response.branchId,
            companyId: response.companyId,
            prefixType: PREFIX_MODULES.RECEIPT,
            model: PosPaymentModel,
            fieldName: "paymentNo",
          }),
          createdBy: user?._id || null,
          updatedBy: user?._id || null,
        };
        await createOne(PosPaymentModel, paymentData);
      }
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.addDataSuccess("POS Order"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, error?.message || responseMessage?.internalServerError, {}, error));
  }
};

export const editPosOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;

    const { error, value } = editPosOrderSchema.validate(req.body);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    const isExist = await getFirstMatch(PosOrderModel, { _id: value?.posOrderId, isDeleted: false }, {}, {});

    if (!isExist) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(new apiResponse(HTTP_STATUS.NOT_FOUND, responseMessage?.getDataNotFound("POS Order"), {}, {}));
    }

    // Check if the associated cash register is closed
    if (isExist.posCashRegisterId) {
      const register = await PosCashRegisterModel.findById(isExist.posCashRegisterId);
      if (register && register.status === CASH_REGISTER_STATUS.CLOSED) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "This order cannot be edited because its associated cash register has been closed.", {}, {}));
      }
    } else {
      // Fallback for orders without posCashRegisterId (Historical data)
      const register = await PosCashRegisterModel.findOne({
        companyId: isExist.companyId,
        branchId: isExist.branchId,
        createdAt: { $lte: isExist.createdAt },
        isDeleted: false,
      }).sort({ createdAt: -1 });

      if (register && register.status === CASH_REGISTER_STATUS.CLOSED) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "This order cannot be edited because its associated cash register has been closed.", {}, {}));
      }
    }

    if (value.couponId && !(await checkIdExist(couponModel, value.couponId, "Coupon", res))) return;

    if (value.salesManId && !(await checkIdExist(userModel, value.salesManId, "Sales Man", res))) return;

    // Validate customer if being changed
    if (value.customerId && value.customerId !== isExist.customerId?.toString()) {
      if (!(await checkIdExist(contactModel, value.customerId, "Customer", res))) return;
      const customer = await getFirstMatch(contactModel, { _id: value.customerId, isDeleted: false }, {}, {});
      if (customer) {
        value.customerName = customer.companyName || `${customer.firstName} ${customer.lastName || ""}`.trim();
      }
    }

    // Validate products exist

    if (value?.items) {
      for (const item of value?.items) {
        if (!(await checkIdExist(productModel, item?.productId, "Product", res))) return;
        if (!(await checkIdExist(taxModel, item.taxId, "Tax", res))) return;
      }

      // Check stock qty
      if (!(await checkStockQty(value.items, isExist.branchId, res, isExist.items))) return;
    }

    if (value?.additionalCharges) {
      for (const item of value.additionalCharges) {
        if (!(await checkIdExist(additionalChargeModel, item?.chargeId, "Additional Charge", res))) return;
        if (!(await checkIdExist(taxModel, item.taxId, "Tax", res))) return;
      }
    }

    // Update hold date if status is being changed to hold
    if (value.status === POS_ORDER_STATUS.HOLD && isExist.status !== POS_ORDER_STATUS.HOLD) {
      value.holdDate = new Date();
    }

    value.updatedBy = user?._id || null;

    // Handle payment logic for edit
    const totalAmount = value.totalAmount !== undefined ? value.totalAmount : isExist.totalAmount;
    const oldPaidAmount = isExist.paidAmount || 0;

    let newPaidAmount = oldPaidAmount;
    let paymentDiff = 0;

    if (value.multiplePayments && value.multiplePayments.length > 0) {
      paymentDiff = value.multiplePayments.reduce((acc, curr) => acc + (curr.amount || 0), 0);
      newPaidAmount = oldPaidAmount + paymentDiff;
      value.paidAmount = newPaidAmount;
    } else if (value.paidAmount !== undefined) {
      newPaidAmount = value.paidAmount;
      paymentDiff = newPaidAmount - oldPaidAmount;
    }

    const dueAmount = Math.max(0, totalAmount - newPaidAmount);
    value.dueAmount = dueAmount;

    if (newPaidAmount >= totalAmount) {
      value.paymentStatus = POS_PAYMENT_STATUS.PAID;
      value.status = POS_ORDER_STATUS.COMPLETED;
      if (totalAmount === 0 && req.body.status === POS_ORDER_STATUS.HOLD) {
        value.status = POS_ORDER_STATUS.HOLD;
      }
    } else if (newPaidAmount > 0 && newPaidAmount < totalAmount) {
      value.paymentStatus = POS_PAYMENT_STATUS.PARTIAL;
    } else {
      value.paymentStatus = POS_PAYMENT_STATUS.UNPAID;
    }

    // Handle Pay Later status within posOrder
    if (dueAmount > 0) {
      value.payLater = {
        ...(isExist.payLater || {}),
        ...(value.payLater || {}),
        status: newPaidAmount > 0 ? PAY_LATER_STATUS.PARTIAL : PAY_LATER_STATUS.OPEN,
      };
    } else {
      value.payLater = {
        ...(isExist.payLater || {}),
        ...(value.payLater || {}),
        status: PAY_LATER_STATUS.SETTLED,
        settledDate: new Date(),
      };
    }

    // Handle discount logic for edit
    if (value.discountId !== undefined && value.discountId?.toString() !== isExist.discountId?.toString()) {
      if (isExist.discountId) {
        await revertDiscount(isExist.discountId.toString(), isExist.customerId?.toString());
      }
      if (value.discountId) {
        const discountResponse = await applyPosDiscount(value.discountId, value.customerId || isExist.customerId?.toString());
        if (discountResponse !== "Discount applied successfully") {
          return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, discountResponse, {}, {}));
        }
      }
    }

    // Map to model name for refPath validation
    if (value.redeemCreditType) {
      if (value.redeemCreditType === REDEEM_CREDIT_TYPE.CREDIT_NOTE) value.redeemCreditType = REDEEM_CREDIT_MODEL.CREDIT_NOTE;
      else if (value.redeemCreditType === REDEEM_CREDIT_TYPE.ADVANCE_PAYMENT) value.redeemCreditType = REDEEM_CREDIT_MODEL.ADVANCE_PAYMENT;
    }

    // --- Handle Credit Redemption Synchronization ---
    const oldRedeemId = isExist.redeemCreditId?.toString();
    const newRedeemId = value.redeemCreditId?.toString();
    const oldAmount = Number(isExist.redeemCreditAmount) || 0;
    const newAmount = Number(value.redeemCreditAmount) || 0;

    if (oldRedeemId !== newRedeemId) {
      if (oldRedeemId) {
        await revertRedeemCredit(oldRedeemId, isExist.redeemCreditType, oldAmount, isExist._id?.toString());
      }
      if (newRedeemId) {
        const applyRes = await applyRedeemCredit(newRedeemId, value.redeemCreditType, newAmount, value.customerId || isExist.customerId?.toString(), isExist._id?.toString());
        if (typeof applyRes === "string" && applyRes !== "Redeem credit applied successfully") {
          return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, applyRes, {}, {}));
        }
      }
    } else if (oldRedeemId && oldAmount !== newAmount) {
      const diff = newAmount - oldAmount;
      if (diff > 0) {
        const applyRes = await applyRedeemCredit(oldRedeemId, isExist.redeemCreditType, diff, isExist.customerId?.toString(), isExist._id?.toString());
        if (typeof applyRes === "string" && applyRes !== "Redeem credit applied successfully") {
          return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, applyRes, {}, {}));
        }
      } else if (diff < 0) {
        await revertRedeemCredit(oldRedeemId, isExist.redeemCreditType, Math.abs(diff), isExist._id?.toString());
        // await applyRedeemCredit(oldRedeemId, isExist.redeemCreditType, newAmount, isExist.customerId?.toString(), isExist._id?.toString());
      }
    }
    // ------------------------------------------------

    const response = await updateData(PosOrderModel, { _id: value?.posOrderId }, value, {});

    if (!response) {
      return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, responseMessage?.updateDataError("POS Order"), {}, {}));
    }

    // --- Stock Management Logic ---
    const oldStatus = isExist.status;
    const newStatus = response.status;
    const wasActive = oldStatus !== POS_ORDER_STATUS.CANCELLED;
    const isActive = newStatus !== POS_ORDER_STATUS.CANCELLED;

    // 1. Revert the old quantities back to stock if it was active
    if (wasActive) {
      for (const item of isExist.items) {
        let deductFromParent = false;
        let parentStockRatio = 1;
        if (item.variantId) {
          deductFromParent = true;
          const product = await productModel.findById(item.productId).lean();
          if (product && product.variants) {
            const variant = product.variants.find((v: any) => v._id.toString() === item.variantId.toString()) as any;
            if (variant) {
              parentStockRatio = variant.packQty || 1;
            }
          }
        }

        const stockMatchCriteria: any = {
          productId: item.productId,
          branchId: isExist.branchId,
          isDeleted: false,
        };
        if (deductFromParent) {
          stockMatchCriteria.variantId = { $exists: false };
        } else if (item.variantId) {
          stockMatchCriteria.variantId = item.variantId;
        } else {
          stockMatchCriteria.variantId = { $exists: false };
        }

        await incrementStock(
          stockMatchCriteria,
          item.qty * parentStockRatio
        );
      }
    }

    // 2. Deduct the new quantities from stock if it is now active
    if (isActive) {
      for (const item of response.items) {
        let deductFromParent = false;
        let parentStockRatio = 1;
        if (item.variantId) {
          deductFromParent = true;
          const product = await productModel.findById(item.productId).lean();
          if (product && product.variants) {
            const variant = product.variants.find((v: any) => v._id.toString() === item.variantId.toString()) as any;
            if (variant) {
              parentStockRatio = variant.packQty || 1;
            }
          }
        }

        const stockMatchCriteria: any = {
          productId: item.productId,
          branchId: response.branchId,
          isDeleted: false,
        };
        if (deductFromParent) {
          stockMatchCriteria.variantId = { $exists: false };
        } else if (item.variantId) {
          stockMatchCriteria.variantId = item.variantId;
        } else {
          stockMatchCriteria.variantId = { $exists: false };
        }

        await deductStock(
          stockMatchCriteria,
          item.qty * parentStockRatio
        );
      }
    }
    // -------------------------------

    // --- Loyalty Points Logic ---
    const loyaltyConfig = await getFirstMatch(loyaltyPointsModel, { companyId: response.companyId, isActive: true }, {}, {});
    if (loyaltyConfig && loyaltyConfig.amount > 0 && loyaltyConfig.points > 0) {
      // 1. Revert old points if it was active
      if (wasActive && isExist.customerId) {
        const oldPoints = Math.floor(isExist.totalAmount / loyaltyConfig.amount) * loyaltyConfig.points;
        if (oldPoints > 0) {
          await contactModel.findByIdAndUpdate(isExist.customerId, {
            $inc: { loyaltyPoints: -oldPoints },
          });
        }
      }

      // 2. Apply new points if it is now active
      if (isActive && response.customerId) {
        const newPoints = Math.floor(response.totalAmount / loyaltyConfig.amount) * loyaltyConfig.points;
        if (newPoints > 0) {
          await contactModel.findByIdAndUpdate(response.customerId, {
            $inc: { loyaltyPoints: newPoints },
          });
        }
      }
    }
    // ----------------------------

    // Add payment entry if there's a difference
    if (paymentDiff > 0) {
      if (value.multiplePayments && value.multiplePayments.length > 0) {
        for (const payment of value.multiplePayments) {
          if (payment.amount > 0) {
            const paymentData = {
              companyId: response.companyId,
              branchId: response.branchId,
              posOrderId: response._id,
              posCashRegisterId: response.posCashRegisterId,
              partyId: response.customerId,
              amount: payment.amount,
              paymentMode: payment.method,
              voucherType: POS_VOUCHER_TYPE.SALES,
              paymentType: POS_PAYMENT_TYPE.AGAINST_BILL,
              paymentNo: await getAndIncrementPrefix({
                branchId: response.branchId,
                companyId: response.companyId,
                prefixType: PREFIX_MODULES.RECEIPT,
                model: PosPaymentModel,
                fieldName: "paymentNo",
              }),
              createdBy: user?._id || null,
              updatedBy: user?._id || null,
            };
            await createOne(PosPaymentModel, paymentData);
          }
        }
      } else {
        const paymentData = {
          companyId: response.companyId,
          branchId: response.branchId,
          posOrderId: response._id,
          posCashRegisterId: response.posCashRegisterId,
          partyId: response.customerId,
          amount: paymentDiff,
          paymentMode: value.paymentMethod || PAYMENT_MODE.CASH,
          voucherType: POS_VOUCHER_TYPE.SALES,
          paymentType: POS_PAYMENT_TYPE.AGAINST_BILL,
          paymentNo: await getAndIncrementPrefix({
            branchId: response.branchId,
            companyId: response.companyId,
            prefixType: PREFIX_MODULES.RECEIPT,
            model: PosPaymentModel,
            fieldName: "paymentNo",
          }),
          createdBy: user?._id || null,
          updatedBy: user?._id || null,
        };
        await createOne(PosPaymentModel, paymentData);
      }
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.updateDataSuccess("POS Order"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const deletePosOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const { error, value } = deletePosOrderSchema.validate(req.params);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    const isExist = await getFirstMatch(PosOrderModel, { _id: value?.id, isDeleted: false }, {}, {});
    if (!isExist) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(new apiResponse(HTTP_STATUS.NOT_FOUND, responseMessage?.getDataNotFound("POS Order"), {}, {}));
    }

    // Check if the associated cash register is closed
    if (isExist.posCashRegisterId) {
      const register = await PosCashRegisterModel.findById(isExist.posCashRegisterId);
      if (register && register.status === CASH_REGISTER_STATUS.CLOSED) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "This order cannot be deleted because its associated cash register has been closed.", {}, {}));
      }
    } else {
      // Fallback for orders without posCashRegisterId (Historical data)
      const register = await PosCashRegisterModel.findOne({
        companyId: isExist.companyId,
        branchId: isExist.branchId,
        createdAt: { $lte: isExist.createdAt },
        isDeleted: false,
      }).sort({ createdAt: -1 });

      if (register && register.status === CASH_REGISTER_STATUS.CLOSED) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "This order cannot be deleted because its associated cash register has been closed.", {}, {}));
      }
    }

    // Prevent deletion if return orders exist
    const hasReturns = await returnPosOrderModel.findOne({
      posOrderId: isExist._id,
      isDeleted: false,
    });
    if (hasReturns) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Cannot delete order with active returns. Please delete the return order first.", {}, {}));
    }

    // -----------------------------------------------------------
    // --- Stock Management Logic ---
    // Revert stock if the order was not cancelled
    if (isExist.status !== POS_ORDER_STATUS.CANCELLED) {
      for (const item of isExist.items) {
        let deductFromParent = false;
        let parentStockRatio = 1;
        if (item.variantId) {
          deductFromParent = true;
          const product = await productModel.findById(item.productId).lean();
          if (product && product.variants) {
            const variant = product.variants.find((v: any) => v._id.toString() === item.variantId.toString()) as any;
            if (variant) {
              parentStockRatio = variant.packQty || 1;
            }
          }
        }

        const stockMatchCriteria: any = {
          productId: item.productId,
          branchId: isExist.branchId,
          isDeleted: false,
        };
        if (deductFromParent) {
          stockMatchCriteria.variantId = { $exists: false };
        } else if (item.variantId) {
          stockMatchCriteria.variantId = item.variantId;
        } else {
          stockMatchCriteria.variantId = { $exists: false };
        }

        await incrementStock(
          stockMatchCriteria,
          item.qty * parentStockRatio
        );
      }
    }

    let response;
    if (isExist.status === POS_ORDER_STATUS.HOLD) {
      // if order status is hold then permanent delete it
      response = await PosOrderModel.deleteOne({
        _id: new ObjectId(value?.id),
      });
      // Also permanent delete any associated payments
      await PosPaymentModel.deleteMany({ posOrderId: new ObjectId(value?.id) });
    } else {
      // otherwise just softdelete it
      const payload = {
        isDeleted: true,
        updatedBy: user?._id || null,
      };
      response = await updateData(PosOrderModel, { _id: new ObjectId(value?.id) }, payload, {});

      // Soft delete associated payments
      await PosPaymentModel.updateMany({ posOrderId: new ObjectId(value?.id) }, { isDeleted: true, updatedBy: user?._id || null });
    }

    if (!response) {
      return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, responseMessage?.deleteDataError("POS Order"), {}, {}));
    }

    // --- Revert Coupon, Loyalty Campaign, and Redeem Credit ---
    if (isExist.couponId && isExist.customerId) {
      await revertCoupon(isExist.couponId, isExist.customerId);
    }
    if (isExist.discountId) {
      await revertDiscount(isExist.discountId.toString(), isExist.customerId?.toString());
    }
    if (isExist.loyaltyId && isExist.customerId) {
      await revertLoyalty(isExist.loyaltyId, isExist.customerId);
    }
    if (isExist.redeemCreditId && isExist.redeemCreditAmount > 0) {
      await revertRedeemCredit(isExist.redeemCreditId, isExist.redeemCreditType, isExist.redeemCreditAmount, isExist._id);
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.deleteDataSuccess("POS Order"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const posOrderDropDown = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id;
    const branchId = user?.branchId?._id;
    const { customerFilter, branchFilter, companyFilter, duePaymentFilter, search, returnableFilter, includeId } = req.query;

    let criteria: any = { isDeleted: false, isActive: true };

    if (companyId) {
      criteria.companyId = companyId;
    }

    if (companyFilter) {
      criteria.companyId = new ObjectId(companyFilter as string);
    }
    if (branchId) {
      criteria.branchId = branchId;
    }
    if (branchFilter) {
      criteria.branchId = new ObjectId(branchFilter as string);
    }
    if (customerFilter) {
      criteria.customerId = new ObjectId(customerFilter as string);
    }

    if (duePaymentFilter === true || duePaymentFilter === "true") {
      criteria.dueAmount = { $gt: 0 };
    }

    if (search) {
      criteria.orderNo = { $regex: search, $options: "si" };
    }

    if (returnableFilter === true || returnableFilter === "true") {
      criteria.status = POS_ORDER_STATUS.COMPLETED;
    }

    criteria = handleIncludeId(criteria, includeId);

    const response = await PosOrderModel.find(criteria, {
      orderNo: 1,
      totalAmount: 1,
      dueAmount: 1,
      paidAmount: 1,
      customerId: 1,
      branchId: 1,
    })
      .populate([{ path: "branchId", select: "name" }])
      .sort({ createdAt: -1 })
      .limit(100);

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("POS Order Dropdown"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const getAllPosOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id;
    const branchId = user?.branchId?._id;
    let { page, limit, search, activeFilter, companyFilter, statusFilter, customerFilter, duePaymentFilter, paymentStatusFilter, methodFilter, branchFilter, tableNoFilter, orderTypeFilter, startDate, endDate, lastBillFilter, orderListFilter } = req.query;

    page = Number(page);
    limit = Number(limit);

    let criteria: any = { isDeleted: false };

    if (companyId) {
      criteria.companyId = companyId;
    }

    if (companyFilter) {
      criteria.companyId = companyFilter;
    }

    if (branchId) {
      criteria.branchId = branchId;
    }
    if (branchFilter) {
      criteria.branchId = new ObjectId(branchFilter);
    }
    if (customerFilter) {
      criteria.customerId = new ObjectId(customerFilter);
    }

    if (duePaymentFilter == "true") {
      criteria.dueAmount = { $gt: 0 };
    }

    if (activeFilter !== undefined) criteria.isActive = activeFilter == "true";

    if (search) {
      criteria.$or = [{ orderNo: { $regex: search, $options: "si" } }, { tableNo: { $regex: search, $options: "si" } }];
    }

    if (statusFilter) {
      criteria.status = statusFilter;
    }

    if (paymentStatusFilter) {
      criteria.paymentStatus = paymentStatusFilter;
    }

    if (methodFilter) {
      criteria["multiplePayments.method"] = methodFilter;
    }

    if (orderTypeFilter) {
      criteria.orderType = orderTypeFilter;
    }
    if (tableNoFilter) {
      criteria.tableNo = tableNoFilter;
    }

    if (orderListFilter == "true") {
      criteria.status = { $ne: POS_ORDER_STATUS.HOLD };
    }

    applyDateFilter(criteria, startDate as string, endDate as string);

    const options = {
      sort: { createdAt: -1 },
      ...(lastBillFilter === "true" && { limit: 1, skip: 0 }),
      populate: [
        { path: "branchId", select: "name" },
        { path: "companyId", select: "name" },
        { path: "salesManId", select: "fullName" },
        {
          path: "customerId",
          select: "firstName lastName companyName email phoneNo address.state",
          populate: [{ path: "address.state", select: "name" }],
        },
        { path: "items.productId", select: "name sku itemCode barcode barcodeType variants" },
        { path: "invoiceId", select: "documentNo" },
        { path: "additionalCharges.taxId", select: "name percentage" },
        { path: "additionalCharges.chargeId", select: "name" },
        { path: "posCashRegisterId", select: "registerNo status" },
        { path: "payLater.paymentTermsId", select: "name day" },
        { path: "createdBy", select: "fullName userType" },
      ],
      ...(lastBillFilter !== "true" && { skip: (page - 1) * limit, limit }),
    };

    const response = await getDataWithSorting(PosOrderModel, criteria, {}, options);

    const productIds: any = [...new Set(response.flatMap((order) => order?.items?.map((i) => i.productId?._id?.toString())))];

    const stockData = await stockModel
      .find(
        {
          productId: { $in: productIds },
          companyId: criteria.companyId,
          ...(criteria.branchId && { branchId: criteria.branchId }),
          isDeleted: false,
        },
        { productId: 1, variantId: 1, salesTaxId: 1, purchaseTaxId: 1, isSalesTaxIncluding: 1, isPurchaseTaxIncluding: 1 },
      )
      .populate("salesTaxId", "name percentage")
      .populate("purchaseTaxId", "name percentage");

    const taxMap = {};
    for (const s of stockData) {
      const variantIdStr = s.variantId ? s.variantId.toString() : "null";
      const key = `${s.productId.toString()}_${variantIdStr}`;
      taxMap[key] = { salesTaxId: s.salesTaxId, purchaseTaxId: s.purchaseTaxId, isSalesTaxIncluding: s.isSalesTaxIncluding, isPurchaseTaxIncluding: s.isPurchaseTaxIncluding };
    }

    response.forEach((order) => {
      order.items.forEach((item) => {
        const product = item.productId;
        if (!product) return;
        const variantIdStr = item.variantId ? item.variantId.toString() : "null";
        const key = `${product._id.toString()}_${variantIdStr}`;
        const tax = taxMap[key];

        const updatedProduct = {
          ...product,
          salesTaxId: tax?.salesTaxId || null,
          purchaseTaxId: tax?.purchaseTaxId || null,
          isSalesTaxIncluding: tax?.isSalesTaxIncluding ?? null,
          isPurchaseTaxIncluding: tax?.isPurchaseTaxIncluding ?? null,
          variantId: item.variantId || null,
        };

        const matchedVariant = item.variantId
          ? (product.variants || []).find((v: any) => v._id.toString() === item.variantId.toString())
          : null;

        if (matchedVariant) {
          updatedProduct.name = `${product.name} - ${matchedVariant.name}`;
          if (matchedVariant.sku) updatedProduct.sku = matchedVariant.sku;
          if (matchedVariant.itemCode) updatedProduct.itemCode = matchedVariant.itemCode;
          if (matchedVariant.barcode) updatedProduct.barcode = matchedVariant.barcode;
          if (matchedVariant.barcodeType) updatedProduct.barcodeType = matchedVariant.barcodeType;
          updatedProduct.isActive = matchedVariant.isActive ?? updatedProduct.isActive;
          if (matchedVariant.attributes) updatedProduct.attributes = matchedVariant.attributes;
        }

        item.productId = updatedProduct;
      });
    });

    const totalData = await countData(PosOrderModel, criteria);

    const totalPages = Math.ceil(totalData / limit) || 1;

    const state = {
      page,
      limit,
      totalPages,
    };

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("POS Order"), { posOrder_data: response, totalData, state }, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const getOnePosOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { error, value } = getPosOrderSchema.validate(req.params);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    const response = await getFirstMatch(
      PosOrderModel,
      { _id: value?.id, isDeleted: false },
      {},
      {
        populate: [
          { path: "branchId", select: "name" },
          { path: "companyId", select: "name" },
          { path: "salesManId", select: "fullName" },
          {
            path: "customerId",
            select: "firstName lastName companyName email phoneNo",
          },
          {
            path: "items.productId",
            select: "-isDeleted -isActive -createdAt -updatedAt -createdBy -updatedBy -images -nutrition",
            populate: [
              { path: "brandId", select: "name" },
              { path: "categoryId", select: "name" },
            ],
          },
          { path: "invoiceId", select: "documentNo" },
          { path: "additionalCharges.taxId", select: "name percentage" },
          { path: "additionalCharges.chargeId", select: "name" },
          { path: "posCashRegisterId", select: "name status" },
          { path: "payLater.paymentTermsId", select: "name day" },
          { path: "createdBy", select: "fullName userType" },
        ],
      },
    );

    if (!response) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(new apiResponse(HTTP_STATUS.NOT_FOUND, responseMessage?.getDataNotFound("POS Order"), {}, {}));
    }

    const productIds = response?.items?.map((item) => item?.productId?._id);

    const stockResponse = await getDataWithSorting(
      stockModel,
      {
        isDeleted: false,
        isActive: true,
        companyId: response?.companyId,
        branchId: response?.branchId,
        productId: { $in: productIds },
      },
      {
        productId: 1,
        variantId: 1,
        qty: 1,
        mrp: 1,
        sellingDiscount: 1,
        sellingPrice: 1,
        sellingMargin: 1,
        landingCost: 1,
        purchasePrice: 1,
        purchaseTaxId: 1,
        salesTaxId: 1,
        isPurchaseTaxIncluding: 1,
        isSalesTaxIncluding: 1,
      },
      {
        sort: { updatedAt: -1 },
        populate: [
          { path: "purchaseTaxId", select: "name percentage" },
          { path: "salesTaxId", select: "name percentage" },
          { path: "uomId", select: "name code" },
        ],
      },
    );

    const stockMap = stockResponse.reduce((acc, stock) => {
      const variantIdStr = stock.variantId ? stock.variantId.toString() : "null";
      const key = `${stock.productId.toString()}_${variantIdStr}`;
      acc[key] = stock;
      return acc;
    }, {});

    const updatedResponse = {
      ...response,
      items: response.items.map((item) => {
        const product = item.productId;
        if (product && product._id) {
          const variantIdStr = item.variantId ? item.variantId.toString() : "null";
          const stockKey = `${product._id.toString()}_${variantIdStr}`;
          const stock = stockMap[stockKey];

          const matchedVariant = item.variantId
            ? (product.variants || []).find((v: any) => v._id.toString() === item.variantId.toString())
            : null;

          const updatedProduct = {
            ...product,
            qty: stock?.qty ?? 0,
            purchasePrice: stock?.purchasePrice ?? (matchedVariant ? (matchedVariant.purchasePrice ?? 0) : product.purchasePrice),
            landingCost: stock?.landingCost ?? product.landingCost,
            mrp: stock?.mrp ?? (matchedVariant ? (matchedVariant.mrp ?? 0) : product.mrp),
            sellingPrice: stock?.sellingPrice ?? (matchedVariant ? (matchedVariant.sellingPrice ?? 0) : product.sellingPrice),
            sellingDiscount: stock?.sellingDiscount ?? product.sellingDiscount,
            sellingMargin: stock?.sellingMargin ?? product.sellingMargin,
            purchaseTaxId: stock?.purchaseTaxId,
            salesTaxId: stock?.salesTaxId,
            isPurchaseTaxIncluding: stock?.isPurchaseTaxIncluding,
            isSalesTaxIncluding: stock?.isSalesTaxIncluding,
            uomId: stock?.uomId,
            variantId: item.variantId || null,
          };

          if (matchedVariant) {
            updatedProduct.name = `${product.name} - ${matchedVariant.name}`;
            if (matchedVariant.sku) updatedProduct.sku = matchedVariant.sku;
            if (matchedVariant.itemCode) updatedProduct.itemCode = matchedVariant.itemCode;
            if (matchedVariant.barcode) updatedProduct.barcode = matchedVariant.barcode;
            if (matchedVariant.barcodeType) updatedProduct.barcodeType = matchedVariant.barcodeType;
            updatedProduct.isActive = matchedVariant.isActive ?? updatedProduct.isActive;
            if (matchedVariant.attributes) updatedProduct.attributes = matchedVariant.attributes;
          }

          item.productId = updatedProduct;
        }
        return item;
      }),
    };

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("POS Order"), updatedResponse, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const getAllHoldOrders = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id;
    const { search } = req.query;

    let criteria: any = { isDeleted: false, status: POS_ORDER_STATUS.HOLD };
    if (companyId) {
      criteria.companyId = companyId;
    }
    const branchId = user?.branchId?._id;
    if (branchId) {
      criteria.branchId = branchId;
    }

    if (search) {
      criteria.$or = [{ orderNo: { $regex: search, $options: "si" } }, { customerName: { $regex: search, $options: "si" } }, { tableNo: { $regex: search, $options: "si" } }];
    }

    const options = {
      sort: { holdDate: -1 },
      populate: [
        { path: "branchId", select: "name" },
        { path: "companyId", select: "name" },
        { path: "salesManId", select: "fullName" },
        { path: "customerId", select: "firstName lastName companyName phoneNo" },
        { path: "posCashRegisterId", select: "registerNo status" },
        { path: "payLater.paymentTermsId", select: "name day" },
        {
          path: "items.productId",
          select: "-isDeleted -isActive -createdAt -updatedAt -createdBy -updatedBy -images -nutrition",
        },
        { path: "createdBy", select: "fullName userType" },
      ],
      limit: 100,
    };
    const response = await getDataWithSorting(PosOrderModel, criteria, {}, options);

    const productIds = response?.map((order) => order?.items?.map((item) => item?.productId?._id)).flat();

    const stockResponse = await getDataWithSorting(
      stockModel,
      {
        isDeleted: false,
        isActive: true,
        companyId: criteria.companyId,
        ...(criteria.branchId && { branchId: criteria.branchId }),
        productId: { $in: productIds },
      },
      {
        productId: 1,
        variantId: 1,
        qty: 1,
        mrp: 1,
        sellingDiscount: 1,
        sellingPrice: 1,
        sellingMargin: 1,
        landingCost: 1,
        purchasePrice: 1,
        purchaseTaxId: 1,
        salesTaxId: 1,
        isPurchaseTaxIncluding: 1,
        isSalesTaxIncluding: 1,
      },
      {
        sort: { updatedAt: -1 },
        populate: [
          { path: "purchaseTaxId", select: "name percentage" },
          { path: "salesTaxId", select: "name percentage" },
          { path: "uomId", select: "name code" },
        ],
      },
    );

    const stockMap = stockResponse.reduce((acc, stock) => {
      const variantIdStr = stock.variantId ? stock.variantId.toString() : "null";
      const key = `${stock.productId.toString()}_${variantIdStr}`;
      acc[key] = stock;
      return acc;
    }, {});

    const updatedResponse = response.map((order) => {
      if (order.items) {
        order.items = order.items.map((item) => {
          const product = item.productId;
          if (product && product._id) {
            const variantIdStr = item.variantId ? item.variantId.toString() : "null";
            const stockKey = `${product._id.toString()}_${variantIdStr}`;
            const stock = stockMap[stockKey];

            const matchedVariant = item.variantId
              ? (product.variants || []).find((v: any) => v._id.toString() === item.variantId.toString())
              : null;

            const updatedProduct = {
              ...product,
              qty: stock?.qty ?? 0,
              purchasePrice: stock?.purchasePrice ?? (matchedVariant ? (matchedVariant.purchasePrice ?? 0) : product.purchasePrice),
              landingCost: stock?.landingCost ?? product.landingCost,
              mrp: stock?.mrp ?? (matchedVariant ? (matchedVariant.mrp ?? 0) : product.mrp),
              sellingPrice: stock?.sellingPrice ?? (matchedVariant ? (matchedVariant.sellingPrice ?? 0) : product.sellingPrice),
              sellingDiscount: stock?.sellingDiscount ?? product.sellingDiscount,
              sellingMargin: stock?.sellingMargin ?? product.sellingMargin,
              purchaseTaxId: stock?.purchaseTaxId,
              salesTaxId: stock?.salesTaxId,
              isPurchaseTaxIncluding: stock?.isPurchaseTaxIncluding,
              isSalesTaxIncluding: stock?.isSalesTaxIncluding,
              uomId: stock?.uomId,
              variantId: item.variantId || null,
            };

            if (matchedVariant) {
              updatedProduct.name = `${product.name} - ${matchedVariant.name}`;
              if (matchedVariant.sku) updatedProduct.sku = matchedVariant.sku;
              if (matchedVariant.itemCode) updatedProduct.itemCode = matchedVariant.itemCode;
              if (matchedVariant.barcode) updatedProduct.barcode = matchedVariant.barcode;
              if (matchedVariant.barcodeType) updatedProduct.barcodeType = matchedVariant.barcodeType;
              updatedProduct.isActive = matchedVariant.isActive ?? updatedProduct.isActive;
              if (matchedVariant.attributes) updatedProduct.attributes = matchedVariant.attributes;
            }

            item.productId = updatedProduct;
          }
          return item;
        });
      }
      return order;
    });

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("Hold Orders"), updatedResponse, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const getShortHoldOrders = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id;
    const branchId = user?.branchId?._id;
    const { search, companyFilter, branchFilter } = req.query;

    let criteria: any = { isDeleted: false, status: POS_ORDER_STATUS.HOLD };
    if (companyId) {
      criteria.companyId = companyId;
    }
    if (companyFilter) {
      criteria.companyId = new ObjectId(companyFilter);
    }
    if (branchId) {
      criteria.branchId = branchId;
    }
    if (branchFilter) {
      criteria.branchId = new ObjectId(branchFilter);
    }

    if (search) {
      criteria.$or = [{ orderNo: { $regex: search, $options: "si" } }, { customerName: { $regex: search, $options: "si" } }, { tableNo: { $regex: search, $options: "si" } }];
    }

    const options = {
      sort: { holdDate: -1 },
      populate: [
        { path: "customerId", select: "firstName lastName phoneNo " },
        { path: "branchId", select: "name" },
      ],
      limit: 100,
    };

    const selectedFields = { orderNo: 1, holdDate: 1, totalAmount: 1, customerId: 1, createdAt: 1, branchId: 1 };

    const response = await getDataWithSorting(PosOrderModel, criteria, selectedFields, options);

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("Hold Orders"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const getCustomerPosDetails = async (req, res) => {
  try {
    reqInfo(req);

    const { error, value } = getCustomerPosDetailsSchema.validate(req.params);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }
    const { id } = value;

    const select = "firstName lastName  email phoneNo whatsappNo productDetails loyaltyPoints remarks status";

    const customer = await getFirstMatch(contactModel, { _id: id, isDeleted: false }, select, {});
    if (!customer) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(new apiResponse(HTTP_STATUS.NOT_FOUND, responseMessage?.getDataNotFound("Customer"), {}, {}));
    }

    const posOrders = await getDataWithSorting(PosOrderModel, { customerId: id, isDeleted: false }, {}, { sort: { createdAt: -1 } });

    const totalDueAmount = posOrders.reduce((acc, item) => acc + Number(item.dueAmount || 0), 0);
    const totalPaidAmount = posOrders.reduce((acc, item) => acc + Number(item.paidAmount || 0), 0);
    const totalPurchaseAmount = posOrders.reduce((acc, item) => acc + Number(item.totalAmount || 0), 0);

    const { totalAmount = 0, orderNo = "-", _id = "-", paymentMethod = "-", createdAt = "-" } = posOrders?.[0] ?? {};

    const lastBill = { _id, totalAmount, orderNo, paymentMethod, createdAt };

    const allPurchasedProduct = posOrders.reduce((acc, item) => {
      const product = item.items?.[0];
      if (product) {
        acc[product.productId] = (acc[product.productId] || 0) + 1;
      }
      return acc;
    }, {});

    const mostPurchasedProductId = Object.keys(allPurchasedProduct).reduce((maxProductId, productId) => {
      if (!maxProductId || allPurchasedProduct[productId] > allPurchasedProduct[maxProductId]) {
        return productId;
      }
      return maxProductId;
    }, null);

    let mostPurchasedProduct;
    if (mostPurchasedProductId) {
      mostPurchasedProduct = await getFirstMatch(productModel, { _id: mostPurchasedProductId, isDeleted: false }, "name", {});
    }

    return res.status(HTTP_STATUS.OK).json(
      new apiResponse(
        HTTP_STATUS.OK,
        responseMessage?.getDataSuccess("Customer POS Details"),
        {
          customer,
          totalDueAmount,
          totalPaidAmount,
          totalPurchaseAmount,
          lastBill,
          mostPurchasedProduct,
        },
        {},
      ),
    );
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const releasePosOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const { error, value } = releasePosOrderSchema.validate(req.body);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    const isExist = await getFirstMatch(PosOrderModel, { _id: value?.posOrderId, isDeleted: false }, {}, {});

    if (!isExist) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(new apiResponse(HTTP_STATUS.NOT_FOUND, responseMessage?.getDataNotFound("POS Order"), {}, {}));
    }

    // Check if the associated cash register is closed
    if (isExist.posCashRegisterId) {
      const register = await PosCashRegisterModel.findById(isExist.posCashRegisterId);
      if (register && register.status === CASH_REGISTER_STATUS.CLOSED) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "This order cannot be released because its associated cash register has been closed.", {}, {}));
      }
    } else {
      // Fallback for orders without posCashRegisterId (Historical data)
      const register = await PosCashRegisterModel.findOne({
        companyId: isExist.companyId,
        branchId: isExist.branchId,
        createdAt: { $lte: isExist.createdAt },
        isDeleted: false,
      }).sort({ createdAt: -1 });

      if (register && register.status === CASH_REGISTER_STATUS.CLOSED) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "This order cannot be released because its associated cash register has been closed.", {}, {}));
      }
    }

    if (isExist.status !== POS_ORDER_STATUS.HOLD) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Order is not on hold", {}, {}));
    }

    const payload = {
      status: POS_ORDER_STATUS.PENDING,
      updatedBy: user?._id || null,
    };

    const response = await updateData(PosOrderModel, { _id: value?.posOrderId }, payload, {});

    if (!response) {
      return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, responseMessage?.updateDataError("POS Order"), {}, {}));
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, "POS Order released from hold successfully", response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const getFestivalTags = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id || user?.companyId;

    await ensurePresetFestivalsExist();

    const currentYear = new Date().getFullYear();
    const dynamicYears = getDynamicRollingYears(currentYear);

    // Fetch distinct tags from DB for presets + this company
    const events = await FestivalEventModel.find({
      $or: [{ isPreset: true }, { companyId }],
    }).sort({ year: -1 }).lean();

    const tagMap = new Map<string, { tag: string; label: string; icon: string; description: string; years: number[]; isCustom: boolean }>();

    // First populate all preset metadata with dynamic rolling years
    for (const [tagKey, meta] of Object.entries(PRESET_FESTIVAL_METADATA)) {
      tagMap.set(tagKey, {
        tag: tagKey,
        label: meta.label,
        icon: meta.icon,
        description: meta.description,
        years: [...dynamicYears],
        isCustom: false,
      });
    }

    for (const ev of events) {
      if (!tagMap.has(ev.tag)) {
        tagMap.set(ev.tag, {
          tag: ev.tag,
          label: ev.name.replace(/\s*\d{4}$/, ""),
          icon: "🎉",
          description: ev.description || "Custom Promotional Event",
          years: [ev.year],
          isCustom: !ev.isPreset,
        });
      } else {
        const item = tagMap.get(ev.tag)!;
        if (!item.years.includes(ev.year)) {
          item.years.push(ev.year);
          item.years.sort((a, b) => b - a);
        }
      }
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, "Festival tags retrieved successfully", Array.from(tagMap.values()), {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, error?.message || responseMessage?.internalServerError, {}, error));
  }
};

export const getFestivalEvents = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id || user?.companyId;
    const { tag, year } = req.query;

    await ensurePresetFestivalsExist();

    const criteria: any = {
      $or: [{ isPreset: true }, { companyId }],
    };
    if (tag) criteria.tag = (tag as string).toUpperCase();
    if (year) criteria.year = Number(year);

    const events = await FestivalEventModel.find(criteria).sort({ startDate: -1 }).lean();
    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, "Festival events retrieved successfully", events, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, error?.message || responseMessage?.internalServerError, {}, error));
  }
};

export const createFestivalEvent = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id || user?.companyId;
    const { name, tag, year, startDate, endDate, description } = req.body;

    if (!name || !tag || !startDate || !endDate) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Name, tag, start date and end date are required", {}, {}));
    }

    const start = new Date(startDate);
    const end = new Date(endDate);
    const eventYear = Number(year) || start.getFullYear();

    // Upsert company-specific custom festival event so any store can override dates anytime
    const event = await FestivalEventModel.findOneAndUpdate(
      { tag: tag.toUpperCase().trim(), year: eventYear, companyId },
      {
        name,
        tag: tag.toUpperCase().trim(),
        year: eventYear,
        startDate: start,
        endDate: end,
        description: description || "",
        isPreset: false,
        companyId,
        createdBy: user?._id,
      },
      { upsert: true, new: true }
    );

    return res.status(HTTP_STATUS.CREATED).json(new apiResponse(HTTP_STATUS.CREATED, "Festival event saved successfully for your company", event, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, error?.message || responseMessage?.internalServerError, {}, error));
  }
};

export const deleteFestivalEvent = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id || user?.companyId;
    const { id } = req.params;

    const query: any = { companyId, isPreset: false };
    if (id && id.length === 24) {
      query._id = id;
    } else if (id) {
      query.tag = id.toUpperCase();
      if (req.query.year) {
        query.year = Number(req.query.year);
      }
    }

    const result = await FestivalEventModel.deleteMany(query);
    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, "Custom festival dates reset to standard successfully", result, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, error?.message || responseMessage?.internalServerError, {}, error));
  }
};

export const festivalAnalytics = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id || user?.companyId;
    const { tag, year, compareYear, startDate, endDate, compareStartDate, compareEndDate } = req.query;

    await ensurePresetFestivalsExist();

    let currentStart: Date;
    let currentEnd: Date;
    let compareStart: Date | null = null;
    let compareEnd: Date | null = null;
    let selectedEventName = "Festival Analytics";
    let compareEventName = "Comparison Period";
    let activeTag = tag ? (tag as string).toUpperCase() : "NAVRATRI";
    let currentEvent: any = null;

    // 1. Resolve Current Period and Comparison Period
    if (tag) {
      const currentCalendarYear = new Date().getFullYear();
      const targetYear = Number(year) || currentCalendarYear;
      const targetCompareYear = Number(compareYear) || targetYear - 1;

      // Look up current festival for this company (or preset fallback)
      currentEvent = await getOrCreateFestivalEvent(activeTag, targetYear, companyId);

      currentStart = currentEvent.startDate;
      currentEnd = currentEvent.endDate;
      selectedEventName = currentEvent.name;

      // Check if user has explicitly passed custom compare dates
      if (compareStartDate && compareEndDate) {
        compareStart = new Date(compareStartDate as string);
        compareEnd = new Date(compareEndDate as string);
        compareEventName = `Comparison Period (${targetCompareYear})`;
      } else {
        // Look up previous festival for this company
        const prevCustom = await FestivalEventModel.findOne({
          tag: activeTag,
          year: targetCompareYear,
          companyId,
          isPreset: false,
        }).lean();

        if (prevCustom) {
          compareStart = new Date(prevCustom.startDate);
          compareEnd = new Date(prevCustom.endDate);
          compareEventName = prevCustom.name;
        } else if (!currentEvent.isPreset) {
          // If the merchant set a custom date window for this festival, align comparison period to the EXACT same date window shifted by -1 year
          const prevS = new Date(currentStart);
          prevS.setFullYear(prevS.getFullYear() - 1);
          const prevE = new Date(currentEnd);
          prevE.setFullYear(prevE.getFullYear() - 1);
          compareStart = prevS;
          compareEnd = prevE;
          compareEventName = `${selectedEventName} (Same Period ${targetCompareYear})`;
        } else {
          // Standard preset comparison
          const defaultPrev = await getOrCreateFestivalEvent(activeTag, targetCompareYear, companyId);
          compareStart = defaultPrev.startDate;
          compareEnd = defaultPrev.endDate;
          compareEventName = defaultPrev.name;
        }
      }
    } else if (startDate && endDate) {
      currentStart = new Date(startDate as string);
      currentEnd = new Date(endDate as string);
      selectedEventName = "Custom Period";

      if (compareStartDate && compareEndDate) {
        compareStart = new Date(compareStartDate as string);
        compareEnd = new Date(compareEndDate as string);
        compareEventName = "Custom Comparison Period";
      } else {
        const prevS = new Date(currentStart);
        prevS.setFullYear(prevS.getFullYear() - 1);
        const prevE = new Date(currentEnd);
        prevE.setFullYear(prevE.getFullYear() - 1);
        compareStart = prevS;
        compareEnd = prevE;
        compareEventName = "Same Period Last Year";
      }
    } else {
      // Default to current year NAVRATRI
      const currentCalendarYear = new Date().getFullYear();
      const defaultEvent = await getOrCreateFestivalEvent("NAVRATRI", currentCalendarYear, companyId);
      currentEvent = defaultEvent;
      const prevDefaultEvent = await getOrCreateFestivalEvent("NAVRATRI", currentCalendarYear - 1, companyId);
      currentStart = defaultEvent.startDate;
      currentEnd = defaultEvent.endDate;
      selectedEventName = defaultEvent.name;

      if (prevDefaultEvent) {
        compareStart = prevDefaultEvent.startDate;
        compareEnd = prevDefaultEvent.endDate;
        compareEventName = prevDefaultEvent.name;
      }
    }

    // 2. Fetch Orders for Current Period
    const currentOrders = await PosOrderModel.find({
      isDeleted: false,
      companyId,
      status: { $ne: POS_ORDER_STATUS.CANCELLED },
      createdAt: { $gte: currentStart, $lte: currentEnd },
    })
      .populate("customerId")
      .populate({ path: "items.productId", populate: { path: "categoryId" } })
      .lean();

    // 3. Fetch Orders for Comparison Period
    let compareOrders: any[] = [];
    if (compareStart && compareEnd) {
      compareOrders = await PosOrderModel.find({
        isDeleted: false,
        companyId,
        status: { $ne: POS_ORDER_STATUS.CANCELLED },
        createdAt: { $gte: compareStart, $lte: compareEnd },
      })
        .populate("customerId")
        .populate({ path: "items.productId", populate: { path: "categoryId" } })
        .lean();
    }

    // 4. Summaries & Metric Calculations
    let currentTotalSales = 0;
    let currentTotalItems = 0;
    const currentProductMap = new Map<string, any>();
    const customerMap = new Map<string, any>();
    const dailyMap = new Map<string, { date: string; dayLabel: string; sales: number; orders: number }>();

    for (const order of currentOrders) {
      const orderTotal = order.totalAmount || 0;
      currentTotalSales += orderTotal;

      // Daily breakdown
      const orderDate = new Date(order.createdAt).toISOString().split("T")[0];
      if (!dailyMap.has(orderDate)) {
        dailyMap.set(orderDate, { date: orderDate, dayLabel: orderDate, sales: orderTotal, orders: 1 });
      } else {
        const dayItem = dailyMap.get(orderDate)!;
        dayItem.sales += orderTotal;
        dayItem.orders += 1;
      }

      // Customer Tracking
      if (order.customerId) {
        const custId = order.customerId._id.toString();
        if (!customerMap.has(custId)) {
          customerMap.set(custId, {
            _id: order.customerId._id,
            name: `${order.customerId.firstName || ""} ${order.customerId.lastName || ""}`.trim() || order.customerId.companyName || "Walk-in Customer",
            phone: order.customerId.phoneNo ? `${order.customerId.phoneNo.countryCode || ""}${order.customerId.phoneNo.phoneNo}` : "-",
            whatsapp: order.customerId.whatsappNo ? `${order.customerId.whatsappNo.countryCode || ""}${order.customerId.whatsappNo.phoneNo}` : (order.customerId.phoneNo ? `${order.customerId.phoneNo.countryCode || ""}${order.customerId.phoneNo.phoneNo}` : "-"),
            ordersCount: 1,
            totalSpent: orderTotal,
          });
        } else {
          const cust = customerMap.get(custId)!;
          cust.ordersCount += 1;
          cust.totalSpent += orderTotal;
        }
      }

      // Item Tracking
      if (order.items) {
        for (const item of order.items) {
          if (item.productId) {
            const prodId = item.productId._id.toString();
            const qty = item.qty || 0;
            const amount = (item.rate || 0) * qty;
            currentTotalItems += qty;

            if (!currentProductMap.has(prodId)) {
              currentProductMap.set(prodId, {
                _id: prodId,
                name: item.productId.name,
                sku: item.productId.sku || "-",
                category: item.productId.categoryId?.name || "General",
                unitPrice: item.rate || item.productId.sellingPrice || 0,
                currentQty: qty,
                currentRevenue: amount,
                currentOrders: 1,
              });
            } else {
              const p = currentProductMap.get(prodId)!;
              p.currentQty += qty;
              p.currentRevenue += amount;
              p.currentOrders += 1;
            }
          }
        }
      }
    }

    // 5. Compare Period Aggregations
    let compareTotalSales = 0;
    let compareTotalItems = 0;
    const compareProductMap = new Map<string, any>();

    for (const order of compareOrders) {
      const orderTotal = order.totalAmount || 0;
      compareTotalSales += orderTotal;

      if (order.items) {
        for (const item of order.items) {
          if (item.productId) {
            const prodId = item.productId._id.toString();
            const qty = item.qty || 0;
            const amount = (item.rate || 0) * qty;
            compareTotalItems += qty;

            if (!compareProductMap.has(prodId)) {
              compareProductMap.set(prodId, {
                _id: prodId,
                name: item.productId.name,
                sku: item.productId.sku || "-",
                category: item.productId.categoryId?.name || "General",
                unitPrice: item.rate || item.productId.sellingPrice || 0,
                prevQty: qty,
                prevRevenue: amount,
                prevOrders: 1,
              });
            } else {
              const p = compareProductMap.get(prodId)!;
              p.prevQty += qty;
              p.prevRevenue += amount;
              p.prevOrders += 1;
            }
          }
        }
      }
    }

    // 6. Merge Products & Calculate YoY Growth and Stock Recommendations
    const allProductIds = new Set([...currentProductMap.keys(), ...compareProductMap.keys()]);
    const mergedProducts: any[] = [];

    for (const pId of allProductIds) {
      const curr = currentProductMap.get(pId);
      const prev = compareProductMap.get(pId);

      const name = curr?.name || prev?.name || "Product";
      const sku = curr?.sku || prev?.sku || "-";
      const category = curr?.category || prev?.category || "General";
      const unitPrice = curr?.unitPrice || prev?.unitPrice || 0;
      const currentQty = curr?.currentQty || 0;
      const currentRevenue = curr?.currentRevenue || 0;
      const prevQty = prev?.prevQty || 0;
      const prevRevenue = prev?.prevRevenue || 0;

      let qtyGrowth = 0;
      if (prevQty > 0) {
        qtyGrowth = Math.round(((currentQty - prevQty) / prevQty) * 100);
      } else if (currentQty > 0) {
        qtyGrowth = 100;
      }

      let revenueGrowth = 0;
      if (prevRevenue > 0) {
        revenueGrowth = Math.round(((currentRevenue - prevRevenue) / prevRevenue) * 100);
      } else if (currentRevenue > 0) {
        revenueGrowth = 100;
      }

      // Stock & Inventory Recommendation
      let stockRecommendation = "STABLE";
      let recommendationReason = "Sales are steady compared to previous festival.";
      let suggestedOrderQty = Math.round(Math.max(currentQty, prevQty) * 1.1) || 10;

      if (prevQty > 0 && currentQty === 0) {
        stockRecommendation = "HIGH_DEMAND_PREPARE";
        recommendationReason = `High performer in previous festival (${prevQty} units sold). Stock up in advance!`;
        suggestedOrderQty = Math.round(prevQty * 1.15);
      } else if (qtyGrowth > 20) {
        stockRecommendation = "HIGH_DEMAND_INCREASE";
        recommendationReason = `Demand surge (+${qtyGrowth}%). Increase purchase order by +25% to prevent out-of-stock.`;
        suggestedOrderQty = Math.round(currentQty * 1.25);
      } else if (qtyGrowth < -20) {
        stockRecommendation = "LOW_DEMAND_CAUTION";
        recommendationReason = `Sales dipped by ${qtyGrowth}%. Avoid over-purchasing surplus inventory.`;
        suggestedOrderQty = Math.round(currentQty * 0.9);
      }

      mergedProducts.push({
        _id: pId,
        name,
        sku,
        category,
        unitPrice,
        currentQty,
        currentRevenue,
        prevQty,
        prevRevenue,
        qtyGrowth,
        revenueGrowth,
        stockRecommendation,
        recommendationReason,
        suggestedOrderQty,
      });
    }

    // Sort products: prioritize highest revenue / sales
    mergedProducts.sort((a, b) => (b.currentRevenue || b.prevRevenue) - (a.currentRevenue || a.prevRevenue));

    const salesGrowth = compareTotalSales > 0 ? Math.round(((currentTotalSales - compareTotalSales) / compareTotalSales) * 100) : (currentTotalSales > 0 ? 100 : 0);
    const ordersGrowth = compareOrders.length > 0 ? Math.round(((currentOrders.length - compareOrders.length) / compareOrders.length) * 100) : (currentOrders.length > 0 ? 100 : 0);

    const customers = Array.from(customerMap.values())
      .sort((a, b) => b.totalSpent - a.totalSpent)
      .slice(0, 15);

    const dailyTrend = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

    return res.status(HTTP_STATUS.OK).json(
      new apiResponse(HTTP_STATUS.OK, "Festival analytics retrieved successfully", {
        tag: activeTag,
        selectedEventName,
        compareEventName,
        isCustomDates: currentEvent ? !currentEvent.isPreset : false,
        currentEventId: currentEvent?._id || null,
        currentPeriod: {
          startDate: currentStart,
          endDate: currentEnd,
          totalSales: currentTotalSales,
          totalOrders: currentOrders.length,
          totalItemsSold: currentTotalItems,
          averageOrderValue: currentOrders.length ? Math.round(currentTotalSales / currentOrders.length) : 0,
        },
        comparePeriod: {
          startDate: compareStart,
          endDate: compareEnd,
          totalSales: compareTotalSales,
          totalOrders: compareOrders.length,
          totalItemsSold: compareTotalItems,
          averageOrderValue: compareOrders.length ? Math.round(compareTotalSales / compareOrders.length) : 0,
        },
        growth: {
          salesGrowth,
          ordersGrowth,
        },
        products: mergedProducts,
        dailyTrend,
        topCustomers: customers,
      }, {})
    );
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, error?.message || responseMessage?.internalServerError, {}, error));
  }
};

export const getKotOrders = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id || user?.companyId;
    const branchId = req.query.branchId || user?.branchId?._id || user?.branchId;
    const { status, search, date } = req.query;

    // Verify requesting user has KOT view permission
    const kotModule = await moduleModel.findOne({
      tabName: { $regex: /^kot$/i },
      isDeleted: false,
    });
    if (kotModule && user?._id) {
      const perm = await permissionModel.findOne({
        userId: user._id,
        moduleId: kotModule._id,
        isDeleted: false,
        isActive: true,
      });
      if (perm && !perm.view) {
        return res.status(HTTP_STATUS.FORBIDDEN).json(
          new apiResponse(HTTP_STATUS.FORBIDDEN, "You do not have permission to view KOT orders", [], {})
        );
      }
    }

    const matchQuery: any = {
      isDeleted: false,
      tokenNumber: { $gt: 0 },
      kotStatus: { $exists: true, $ne: null },
      status: { $ne: POS_ORDER_STATUS.CANCELLED },
    };

    if (companyId) {
      matchQuery.companyId = new ObjectId(companyId);
    }

    if (branchId) {
      matchQuery.branchId = new ObjectId(branchId);
    }

    // Filter by KOT Status
    if (status && status !== "all") {
      matchQuery.kotStatus = status;
    } else if (!status) {
      // Default: Active kitchen orders (Pending, Preparing, Ready)
      matchQuery.kotStatus = { $in: [KOT_STATUS.PENDING, KOT_STATUS.PREPARING, KOT_STATUS.READY] };
    }

    // Date filter: default to today if not 'all' or specified
    if (date !== "all") {
      const targetDate = date ? new Date(date as string) : new Date();
      const dayStart = new Date(targetDate);
      dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(targetDate);
      dayEnd.setHours(23, 59, 59, 999);
      matchQuery.createdAt = { $gte: dayStart, $lte: dayEnd };
    }

    // Search filter (Token number or Order No)
    if (search) {
      const searchNum = Number(search);
      if (!isNaN(searchNum) && searchNum > 0) {
        matchQuery.$or = [
          { tokenNumber: searchNum },
          { orderNo: { $regex: search, $options: "i" } },
        ];
      } else {
        matchQuery.orderNo = { $regex: search, $options: "i" };
      }
    }

    const orders = await PosOrderModel.find(matchQuery)
      .populate("customerId", "firstName lastName phoneNo companyName")
      .populate("salesManId", "fullName username name email")
      .populate("createdBy", "fullName username name email")
      .populate("items.productId", "name code categoryId")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(HTTP_STATUS.OK).json(
      new apiResponse(HTTP_STATUS.OK, "KOT orders fetched successfully", orders, {})
    );
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(
      new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error)
    );
  }
};

export const updateKotStatus = async (req, res) => {
  reqInfo(req);
  try {
    const { id } = req.params;
    const { error, value } = updateKotStatusSchema.validate(req.body);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(
        new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {})
      );
    }

    const order = await PosOrderModel.findOne({ _id: id, isDeleted: false });
    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(
        new apiResponse(HTTP_STATUS.NOT_FOUND, "POS Order not found", {}, {})
      );
    }

    order.kotStatus = value.kotStatus;
    if (value.kotStatus === KOT_STATUS.PREPARING && !order.kotPreparedAt) {
      // Order started preparing
    } else if (value.kotStatus === KOT_STATUS.READY) {
      order.kotPreparedAt = new Date();
    } else if (value.kotStatus === KOT_STATUS.DELIVERED) {
      order.kotDeliveredAt = new Date();
    }

    await order.save();

    return res.status(HTTP_STATUS.OK).json(
      new apiResponse(HTTP_STATUS.OK, `KOT Status updated to ${value.kotStatus}`, order, {})
    );
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(
      new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error)
    );
  }
};

export const updateKotItemStatus = async (req, res) => {
  reqInfo(req);
  try {
    const { id } = req.params;
    const { error, value } = updateKotItemStatusSchema.validate(req.body);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(
        new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {})
      );
    }

    const order = await PosOrderModel.findOne({ _id: id, isDeleted: false });
    if (!order) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(
        new apiResponse(HTTP_STATUS.NOT_FOUND, "POS Order not found", {}, {})
      );
    }

    if (order.items && order.items[value.itemIndex]) {
      order.items[value.itemIndex].isPrepared = value.isPrepared;

      // Auto update order status if all items are prepared
      const allPrepared = order.items.every((it: any) => it.isPrepared);
      if (allPrepared && order.kotStatus === KOT_STATUS.PREPARING) {
        order.kotStatus = KOT_STATUS.READY;
        order.kotPreparedAt = new Date();
      }

      await order.save();
    }

    return res.status(HTTP_STATUS.OK).json(
      new apiResponse(HTTP_STATUS.OK, "Item status updated", order, {})
    );
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(
      new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error)
    );
  }
};




