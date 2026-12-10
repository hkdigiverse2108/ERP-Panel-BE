import { apiResponse, CASH_REGISTER_STATUS, ESTIMATE_STATUS, HTTP_STATUS, INVOICE_PAYMENT_STATUS, PAYMENT_MODE, POS_PAYMENT_TYPE, POS_VOUCHER_TYPE, PREFIX_MODULES, SALES_ORDER_STATUS } from "../../common";
import { contactModel, SalesOrderModel, productModel, taxModel, uomModel, termsConditionModel, additionalChargeModel, EstimateModel, userModel, PosPaymentModel, PosCashRegisterModel } from "../../database";
import { applyDateFilter, checkBranch, checkCompany, checkIdExist, countData, createOne, getAndIncrementPrefix, getDataWithSorting, getFirstMatch, handleIncludeId, reqInfo, responseMessage, updateData } from "../../helper";
import { addSalesOrderSchema, deleteSalesOrderSchema, editSalesOrderSchema, getSalesOrderSchema } from "../../validation";

const ObjectId = require("mongoose").Types.ObjectId;

const computeSalesOrderPayment = (netAmount: number, rawAdvance?: number, extraPaid: number = 0) => {
  const net = Math.max(0, Number(netAmount || 0));
  const advance = Math.max(0, Number(rawAdvance || 0));
  const paidAmount = Number((advance + Math.max(0, Number(extraPaid || 0))).toFixed(2));
  const balanceAmount = Math.max(0, Number((net - paidAmount).toFixed(2)));
  let paymentStatus: string = INVOICE_PAYMENT_STATUS.UNPAID;
  if (paidAmount > 0 && balanceAmount <= 0) {
    paymentStatus = INVOICE_PAYMENT_STATUS.PAID;
  } else if (paidAmount > 0) {
    paymentStatus = INVOICE_PAYMENT_STATUS.PARTIAL;
  }
  return { advanceAmount: advance, paidAmount, balanceAmount, paymentStatus };
};

export const addSalesOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;

    const { error, value } = addSalesOrderSchema.validate(req.body);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    value.companyId = await checkCompany(user, value);
    value.branchId = await checkBranch(user, value);

    if (!value.companyId) return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, responseMessage?.fieldIsRequired("Company Id"), {}, {}));
    if (!value.branchId) return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, responseMessage?.fieldIsRequired("Branch Id"), {}, {}));

    // Validate customer exists and verify billing/shipping addresses if provided
    const customer = await getFirstMatch(contactModel, { _id: value?.customerId, isDeleted: false }, {}, {});
    if (!customer) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, responseMessage?.getDataNotFound("Customer"), {}, {}));
    }

    if (value.billingAddress) {
      const isBillingValid = customer?.address?.find((addr: any) => addr._id && addr._id.toString() === value.billingAddress.toString());
      if (!isBillingValid) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Invalid Billing Address ID", {}, {}));
      }
    }

    if (value.shippingAddress) {
      const isShippingValid = customer?.address?.find((addr: any) => addr._id && addr._id.toString() === value.shippingAddress.toString());
      if (!isShippingValid) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Invalid Shipping Address ID", {}, {}));
      }
    }

    // Validate products exist
    for (const item of value.items) {
      if (!(await checkIdExist(productModel, item?.productId, "Product", res))) return;
      if (item.uomId && !(await checkIdExist(uomModel, item.uomId, "UOM", res))) return;
      if (item.taxId && !(await checkIdExist(taxModel, item.taxId, "Tax", res))) return;
      if (item.refId && !(await checkIdExist(EstimateModel, item.refId, "Estimate Reference", res))) return;
    }

    // Validate salesman exists if provided
    if (value.salesManId && !(await checkIdExist(userModel, value.salesManId, "Salesman", res))) return;

    // Validate estimate exists if provided
    if (value.selectedEstimateId && !(await checkIdExist(EstimateModel, value.selectedEstimateId, "Selected Estimate", res))) return;

    // Validate additional charge taxes exist
    if (value.additionalCharges) {
      for (const charge of value.additionalCharges) {
        if (charge.chargeId && !(await checkIdExist(additionalChargeModel, charge.chargeId, "Additional Charge", res))) return;
        if (charge.taxId && !(await checkIdExist(taxModel, charge.taxId, "Additional Charge Tax", res))) return;
      }
    }

    // Validate terms and conditions exist
    if (value.termsAndConditionIds && value.termsAndConditionIds.length > 0) {
      for (const tncId of value.termsAndConditionIds) {
        if (!(await checkIdExist(termsConditionModel, tncId, "Terms and Condition", res))) return;
      }
    }

    // Validate transporter if provided
    if (value.shippingDetails && value.shippingDetails.transporterId) {
      if (!(await checkIdExist(contactModel, value.shippingDetails.transporterId, "Transporter", res))) return;
    }

    // Generate document number if not provided using dynamic prefix helper
    if (!value.salesOrderNo) {
      value.salesOrderNo = await getAndIncrementPrefix({
        branchId: value.branchId,
        companyId: value.companyId,
        prefixType: PREFIX_MODULES.SALES_ORDER,
        model: SalesOrderModel,
        fieldName: "salesOrderNo",
      });
    }

    value.createdBy = user?._id || null;
    value.updatedBy = user?._id || null;

    const netAmount = Number(value.transactionSummary?.netAmount || 0);
    const advanceAmt = Number(value.advanceAmount ?? value.paidAmount ?? 0);
    const paymentComputed = computeSalesOrderPayment(netAmount, advanceAmt);
    Object.assign(value, paymentComputed);
    if (!value.paymentMode) value.paymentMode = PAYMENT_MODE.CASH;
    if (value.paymentMode === PAYMENT_MODE.CASH) delete value.bankId;

    const response = await createOne(SalesOrderModel, value);

    if (!response) {
      return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, responseMessage?.addDataError, {}, {}));
    }

    // Create advance Receipt (PosPayment) if advanceAmount > 0
    if (paymentComputed.advanceAmount > 0) {
      const openRegister = await getFirstMatch(
        PosCashRegisterModel,
        { branchId: response.branchId, status: CASH_REGISTER_STATUS.OPEN, isDeleted: false },
        {},
        {},
      );
      const paymentNo = await getAndIncrementPrefix({
        branchId: response.branchId,
        companyId: response.companyId,
        prefixType: PREFIX_MODULES.POS_PAYMENT,
        model: PosPaymentModel,
        fieldName: "paymentNo",
      });
      await createOne(PosPaymentModel, {
        paymentNo,
        voucherType: POS_VOUCHER_TYPE.SALES,
        paymentType: POS_PAYMENT_TYPE.ADVANCE,
        partyId: response.customerId,
        salesOrderId: response._id,
        posCashRegisterId: openRegister?._id || null,
        paymentMode: response.paymentMode || PAYMENT_MODE.CASH,
        ...(response.paymentMode !== PAYMENT_MODE.CASH && response.bankId ? { bankId: response.bankId } : {}),
        totalAmount: netAmount,
        paidAmount: paymentComputed.advanceAmount,
        pendingAmount: paymentComputed.balanceAmount,
        amount: paymentComputed.advanceAmount,
        date: response.date || new Date(),
        remark: `Advance payment for Sales Order ${response.salesOrderNo}`,
        companyId: response.companyId,
        branchId: response.branchId,
        createdBy: user?._id || null,
        updatedBy: user?._id || null,
      });
    }

    // Update the estimate status if sales order is created from an estimate
    if (value.selectedEstimateId) {
      await updateData(EstimateModel, { _id: value.selectedEstimateId }, { status: ESTIMATE_STATUS.ORDER_CREATED }, {});
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.addDataSuccess("Sales Order"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, error.message || responseMessage?.internalServerError, {}, error));
  }
};

export const editSalesOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;

    const { error, value } = editSalesOrderSchema.validate(req.body);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    const isExist = await getFirstMatch(SalesOrderModel, { _id: value?.salesOrderId, isDeleted: false }, {}, {});

    if (!isExist) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(new apiResponse(HTTP_STATUS.NOT_FOUND, responseMessage?.getDataNotFound("Sales Order"), {}, {}));
    }

    // Validate customer if being changed or Validate addresses if provided
    let customerForAddress = null;
    if (value.customerId && value.customerId !== isExist.customerId.toString()) {
      customerForAddress = await getFirstMatch(contactModel, { _id: value.customerId, isDeleted: false }, {}, {});
      if (!customerForAddress) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, responseMessage?.getDataNotFound("Customer"), {}, {}));
      }
    } else if (value.billingAddress || value.shippingAddress) {
      customerForAddress = await getFirstMatch(contactModel, { _id: isExist.customerId, isDeleted: false }, {}, {});
      if (!customerForAddress) {
        return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, responseMessage?.getDataNotFound("Customer"), {}, {}));
      }
    }

    if (customerForAddress) {
      if (value.billingAddress) {
        const isBillingValid = customerForAddress?.address?.find((addr: any) => addr._id && addr._id.toString() === value.billingAddress.toString());
        if (!isBillingValid) {
          return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Invalid Billing Address ID", {}, {}));
        }
      }
      if (value.shippingAddress) {
        const isShippingValid = customerForAddress?.address?.find((addr: any) => addr._id && addr._id.toString() === value.shippingAddress.toString());
        if (!isShippingValid) {
          return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Invalid Shipping Address ID", {}, {}));
        }
      }
    }

    // Validate salesman exists if provided
    if (value.salesManId && !(await checkIdExist(userModel, value.salesManId, "Salesman", res))) return;

    // Validate estimate exists if provided
    if (value.selectedEstimateId && !(await checkIdExist(EstimateModel, value.selectedEstimateId, "Selected Estimate", res))) return;

    // Validate products if items are being updated
    if (value.items && value.items.length > 0) {
      for (const item of value.items) {
        if (!(await checkIdExist(productModel, item?.productId, "Product", res))) return;
        if (item.uomId && !(await checkIdExist(uomModel, item.uomId, "UOM", res))) return;
        if (item.taxId && !(await checkIdExist(taxModel, item.taxId, "Tax", res))) return;
        if (item.refId && !(await checkIdExist(EstimateModel, item.refId, "Estimate Reference", res))) return;
      }
    }

    // Validate additional charge taxes exist
    if (value.additionalCharges && value.additionalCharges.length > 0) {
      for (const charge of value.additionalCharges) {
        if (charge.chargeId && !(await checkIdExist(additionalChargeModel, charge.chargeId, "Additional Charge", res))) return;
        if (charge.taxId && !(await checkIdExist(taxModel, charge.taxId, "Additional Charge Tax", res))) return;
      }
    }

    // Validate terms and conditions exist
    if (value.termsAndConditionIds && value.termsAndConditionIds.length > 0) {
      for (const tncId of value.termsAndConditionIds) {
        if (!(await checkIdExist(termsConditionModel, tncId, "Terms and Condition", res))) return;
      }
    }

    // Validate transporter if provided
    if (value.shippingDetails && value.shippingDetails.transporterId) {
      if (!(await checkIdExist(contactModel, value.shippingDetails.transporterId, "Transporter", res))) return;
    }

    value.updatedBy = user?._id || null;

    const existingAgainstReceipts = await PosPaymentModel.find({
      salesOrderId: isExist._id,
      paymentType: POS_PAYMENT_TYPE.AGAINST_BILL,
      isDeleted: false,
    }).lean();
    const extraPaid = existingAgainstReceipts.reduce((sum: number, p: any) => sum + Number(p.amount || 0) + Number(p.kasar || 0), 0);

    const netAmount = Number(value.transactionSummary?.netAmount ?? isExist.transactionSummary?.netAmount ?? 0);
    const advanceAmt = Number(value.advanceAmount !== undefined ? value.advanceAmount : isExist.advanceAmount || 0);
    const paymentComputed = computeSalesOrderPayment(netAmount, advanceAmt, extraPaid);
    Object.assign(value, paymentComputed);
    if (value.paymentMode === PAYMENT_MODE.CASH) {
      value.bankId = null;
    }

    const response = await updateData(SalesOrderModel, { _id: value?.salesOrderId }, value, {});

    if (!response) {
      return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, responseMessage?.updateDataError("Sales Order"), {}, {}));
    }

    // Sync linked advance PosPayment record
    const existingAdvancePayment = await getFirstMatch(
      PosPaymentModel,
      { salesOrderId: response._id, paymentType: POS_PAYMENT_TYPE.ADVANCE, isDeleted: false },
      {},
      {},
    );
    if (paymentComputed.advanceAmount > 0) {
      const paymentPayload: any = {
        partyId: response.customerId,
        paymentMode: response.paymentMode || PAYMENT_MODE.CASH,
        bankId: response.paymentMode !== PAYMENT_MODE.CASH ? response.bankId || null : null,
        totalAmount: netAmount,
        paidAmount: paymentComputed.advanceAmount,
        pendingAmount: paymentComputed.balanceAmount,
        amount: paymentComputed.advanceAmount,
        date: response.date || new Date(),
        updatedBy: user?._id || null,
      };
      if (existingAdvancePayment) {
        await updateData(PosPaymentModel, { _id: existingAdvancePayment._id }, paymentPayload, {});
      } else {
        const openRegister = await getFirstMatch(
          PosCashRegisterModel,
          { branchId: response.branchId, status: CASH_REGISTER_STATUS.OPEN, isDeleted: false },
          {},
          {},
        );
        const paymentNo = await getAndIncrementPrefix({
          branchId: response.branchId,
          companyId: response.companyId,
          prefixType: PREFIX_MODULES.POS_PAYMENT,
          model: PosPaymentModel,
          fieldName: "paymentNo",
        });
        await createOne(PosPaymentModel, {
          ...paymentPayload,
          paymentNo,
          voucherType: POS_VOUCHER_TYPE.SALES,
          paymentType: POS_PAYMENT_TYPE.ADVANCE,
          salesOrderId: response._id,
          posCashRegisterId: openRegister?._id || null,
          remark: `Advance payment for Sales Order ${response.salesOrderNo}`,
          companyId: response.companyId,
          branchId: response.branchId,
          createdBy: user?._id || null,
        });
      }
    } else if (existingAdvancePayment) {
      await updateData(PosPaymentModel, { _id: existingAdvancePayment._id }, { isDeleted: true, updatedBy: user?._id || null }, {});
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.updateDataSuccess("Sales Order"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const deleteSalesOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const { error, value } = deleteSalesOrderSchema.validate(req.params);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    if (!(await checkIdExist(SalesOrderModel, value?.id, "Sales Order", res))) return;

    const isExist = await getFirstMatch(SalesOrderModel, { _id: value?.id, isDeleted: false }, {}, {});
    if (isExist.status !== "pending") {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, "Sales Order is not in pending state", {}, {}));
    }

    const payload = {
      isDeleted: true,
      updatedBy: user?._id || null,
    };

    const response = await updateData(SalesOrderModel, { _id: new ObjectId(value?.id) }, payload, {});

    if (!response) {
      return res.status(HTTP_STATUS.NOT_IMPLEMENTED).json(new apiResponse(HTTP_STATUS.NOT_IMPLEMENTED, responseMessage?.deleteDataError("Sales Order"), {}, {}));
    }

    // Revert estimate status if this sales order was created from an estimate
    if (response.selectedEstimateId) {
      await updateData(EstimateModel, { _id: response.selectedEstimateId }, { status: ESTIMATE_STATUS.PENDING }, {});
    }

    // Soft-delete any linked PosPayment records for this Sales Order
    await PosPaymentModel.updateMany(
      { salesOrderId: response._id, isDeleted: false },
      { $set: { isDeleted: true, updatedBy: user?._id || null } },
    );

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.deleteDataSuccess("Sales Order"), response, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

const formatSalesOrder = (so: any) => {
  const soObj = so.toObject ? so.toObject() : so;
  if (soObj.items) {
    soObj.items = soObj.items.map((item: any) => {
      const product = item.productId;
      if (product && product._id) {
        const matchedVariant = item.variantId
          ? (product.variants || []).find((v: any) => v._id.toString() === item.variantId.toString())
          : null;

        const updatedProduct = {
          ...product,
          variantId: item.variantId || null,
        };

        if (matchedVariant) {
          item.variant = matchedVariant;
          updatedProduct.name = `${product.name} - ${matchedVariant.name}`;
          if (matchedVariant.sku) updatedProduct.sku = matchedVariant.sku;
          if (matchedVariant.itemCode) updatedProduct.itemCode = matchedVariant.itemCode;
          if (matchedVariant.barcode) updatedProduct.barcode = matchedVariant.barcode;
          if (matchedVariant.barcodeType) updatedProduct.barcodeType = matchedVariant.barcodeType;
          updatedProduct.isActive = matchedVariant.isActive ?? updatedProduct.isActive;
          if (matchedVariant.attributes) updatedProduct.attributes = matchedVariant.attributes;
          updatedProduct.variants = [matchedVariant];
        } else {
          updatedProduct.variants = [];
        }
        item.productId = updatedProduct;
      }
      return item;
    });
  }
  return soObj;
};

export const getAllSalesOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id;
    const branchId = user?.branchId?._id;
    let { page, limit, search, statusFilter, startDate, endDate, activeFilter, companyFilter, customerFilter, branchFilter } = req.query;

    page = Number(page);
    limit = Number(limit);

    let criteria: any = { isDeleted: false };
    if (companyId) {
      criteria.companyId = new ObjectId(companyId);
    }
    if (companyFilter) {
      criteria.companyId = new ObjectId(companyFilter);
    }

    if (branchId) {
      criteria.branchId = branchId;
    }

    if (branchFilter) {
      criteria.branchId = branchFilter;
    }

    if (search) {
      criteria.salesOrderNo = { $regex: search, $options: "si" };
    }
    if (activeFilter !== undefined) criteria.isActive = activeFilter == "true";

    if (statusFilter) {
      criteria.status = statusFilter;
    }

    if (customerFilter) {
      criteria.customerId = new ObjectId(customerFilter);
    }

    applyDateFilter(criteria, startDate as string, endDate as string, "date");

    const options = {
      sort: { createdAt: -1 },
      populate: [
        {
          path: "customerId",
          select: "firstName lastName companyName email phoneNo address",
          populate: [
            { path: "address.country", select: "name" },
            { path: "address.state", select: "name" },
            { path: "address.city", select: "name" },
          ],
        },
        { path: "items.productId", select: "name itemCode variants" },
        { path: "items.taxId", select: "name percentage" },
        { path: "items.uomId", select: "name" },
        { path: "companyId", select: "name " },
        { path: "branchId", select: "name " },
        { path: "selectedEstimateId", select: "estimateNo" },
        { path: "additionalCharges.chargeId", select: "name" },
        { path: "additionalCharges.taxId", select: "name percentage" },
        { path: "termsAndConditionIds", select: "name" },
        { path: "paymentTermsId", select: "name day" },
        { path: "shippingDetails.transporterId", select: "name" },
        { path: "createdBy", select: "fullName userType" },
      ],
      skip: (page - 1) * limit,
      limit,
    };

    const response = await getDataWithSorting(SalesOrderModel, criteria, {}, options);

    // Manually extract billing and shipping addresses from the populated customer object
    const finalResponse = response.map((so: any) => {
      let soObj = formatSalesOrder(so);

      if (soObj.customerId && soObj.customerId.address) {
        const extractAddressFields = (addr: any) => ({
          addressLine1: addr.addressLine1,
          addressLine2: addr.addressLine2,
          country: addr.country,
          state: addr.state,
          city: addr.city,
          pinCode: addr.pinCode,
          _id: addr._id,
        });

        // Trim all addresses in the customer's address array
        soObj.customerId.address = soObj.customerId.address.map(extractAddressFields);

        if (soObj.billingAddress) {
          const billingStr = soObj.billingAddress.toString();
          const billingAddr = soObj.customerId.address.find((addr: any) => addr._id && addr._id.toString() === billingStr);
          if (billingAddr) {
            soObj.billingAddress = extractAddressFields(billingAddr);
          }
        }
        if (soObj.shippingAddress) {
          const shippingStr = soObj.shippingAddress.toString();
          const shippingAddr = soObj.customerId.address.find((addr: any) => addr._id && addr._id.toString() === shippingStr);
          if (shippingAddr) {
            soObj.shippingAddress = extractAddressFields(shippingAddr);
          }
        }
      }
      return soObj;
    });

    // Aggregation for summary statistics
    const statsCriteria: any = { isDeleted: false };
    if (criteria.companyId) {
      statsCriteria.companyId = criteria.companyId;
    }

    if (criteria.branchId) {
      statsCriteria.branchId = criteria.branchId;
    }

    const summaryResults = await SalesOrderModel.aggregate([
      { $match: statsCriteria },
      {
        $facet: {
          allSalesOrders: [{ $count: "count" }],
          pending: [{ $match: { status: SALES_ORDER_STATUS.PENDING } }, { $count: "count" }],
          invoiceCreated: [{ $match: { status: SALES_ORDER_STATUS.INVOICE_CREATED } }, { $count: "count" }],
          deliveryChallanCreated: [{ $match: { status: SALES_ORDER_STATUS.DELIVERY_CHALLAN_CREATED } }, { $count: "count" }],
          cancelled: [{ $match: { status: SALES_ORDER_STATUS.CANCELLED } }, { $count: "count" }],
        },
      },
    ]);

    const summary = {
      allSalesOrders: summaryResults[0].allSalesOrders[0]?.count || 0,
      pending: summaryResults[0].pending[0]?.count || 0,
      invoiceCreated: summaryResults[0].invoiceCreated[0]?.count || 0,
      deliveryChallanCreated: summaryResults[0].deliveryChallanCreated[0]?.count || 0,
      cancelled: summaryResults[0].cancelled[0]?.count || 0,
    };

    const totalData = await countData(SalesOrderModel, criteria);

    const totalPages = Math.ceil(totalData / limit) || 1;

    const state = {
      page,
      limit,
      totalPages,
    };

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("Sales Order"), { salesOrder_data: finalResponse, totalData, summary, state }, {}));

  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

export const getOneSalesOrder = async (req, res) => {
  reqInfo(req);
  try {
    const { error, value } = getSalesOrderSchema.validate(req.params);

    if (error) {
      return res.status(HTTP_STATUS.BAD_REQUEST).json(new apiResponse(HTTP_STATUS.BAD_REQUEST, error?.details[0]?.message, {}, {}));
    }

    const response = await getFirstMatch(
      SalesOrderModel,
      { _id: value?.id, isDeleted: false },
      {},
      {
        populate: [
          {
            path: "customerId",
            select: "firstName lastName companyName email phoneNo address",
            populate: [
              { path: "address.country", select: "name" },
              { path: "address.state", select: "name" },
              { path: "address.city", select: "name" },
            ],
          },
          { path: "items.productId", select: "name itemCode sellingPrice mrp variants" },
          { path: "items.taxId", select: "name percentage type" },
          { path: "companyId", select: "name " },
          { path: "branchId", select: "name " },
          { path: "paymentTermsId", select: "name day" },
          { path: "createdBy", select: "fullName userType" },
          { path: "updatedBy", select: "name userType" },
        ],
      },
    );

    if (!response) {
      return res.status(HTTP_STATUS.NOT_FOUND).json(new apiResponse(HTTP_STATUS.NOT_FOUND, responseMessage?.getDataNotFound("Sales Order"), {}, {}));
    }

    let soObj = formatSalesOrder(response);

    if (soObj.customerId && soObj.customerId.address) {
      const extractAddressFields = (addr: any) => ({
        addressLine1: addr.addressLine1,
        addressLine2: addr.addressLine2,
        country: addr.country,
        state: addr.state,
        city: addr.city,
        pinCode: addr.pinCode,
        _id: addr._id,
      });

      // Trim all addresses in the customer's address array
      soObj.customerId.address = soObj.customerId.address.map(extractAddressFields);

      if (soObj.billingAddress) {
        const billingStr = soObj.billingAddress.toString();
        const billingAddr = soObj.customerId.address.find((addr: any) => addr._id && addr._id.toString() === billingStr);
        if (billingAddr) {
          soObj.billingAddress = extractAddressFields(billingAddr);
        }
      }
      if (soObj.shippingAddress) {
        const shippingStr = soObj.shippingAddress.toString();
        const shippingAddr = soObj.customerId.address.find((addr: any) => addr._id && addr._id.toString() === shippingStr);
        if (shippingAddr) {
          soObj.shippingAddress = extractAddressFields(shippingAddr);
        }
      }
    }

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("Sales Order"), soObj, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};

// Sales Order Dropdown API
export const getSalesOrderDropdown = async (req, res) => {
  reqInfo(req);
  try {
    const { user } = req?.headers;
    const companyId = user?.companyId?._id;
    const branchId = user?.branchId?._id;
    const { customerId, statusFilter, search, companyFilter, branchFilter, includeId } = req.query; // Optional filters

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
      criteria.branchId = branchFilter;
    }

    if (customerId) {
      criteria.customerId = customerId;
    }

    if (statusFilter) {
      criteria.status = statusFilter;
    }

    if (search) {
      criteria.salesOrderNo = { $regex: search, $options: "si" };
    }

    criteria = handleIncludeId(criteria, includeId);

    const options: any = {
      sort: { createdAt: -1 },
      limit: search ? 50 : 1000,
      populate: [
        { path: "customerId", select: "firstName lastName companyName" },
        { path: "branchId", select: "name" },
      ],
    };

    const response = await getDataWithSorting(SalesOrderModel, criteria, { salesOrderNo: 1, date: 1, netAmount: 1, transactionSummary: 1, branchId: 1, advanceAmount: 1, paidAmount: 1, balanceAmount: 1, paymentStatus: 1 }, options);

    const dropdownData = response.map((item) => ({
      _id: item._id,
      name: item.salesOrderNo,
      salesOrderNo: item.salesOrderNo,
      date: item.date,
      netAmount: item.transactionSummary?.netAmount || 0,
      advanceAmount: item.advanceAmount || 0,
      paidAmount: item.paidAmount || 0,
      balanceAmount: item.balanceAmount ?? (item.transactionSummary?.netAmount || 0),
      paymentStatus: item.paymentStatus || INVOICE_PAYMENT_STATUS.UNPAID,
    }));

    return res.status(HTTP_STATUS.OK).json(new apiResponse(HTTP_STATUS.OK, responseMessage?.getDataSuccess("Sales Order Dropdown"), dropdownData, {}));
  } catch (error) {
    console.error(error);
    return res.status(HTTP_STATUS.INTERNAL_SERVER_ERROR).json(new apiResponse(HTTP_STATUS.INTERNAL_SERVER_ERROR, responseMessage?.internalServerError, {}, error));
  }
};



