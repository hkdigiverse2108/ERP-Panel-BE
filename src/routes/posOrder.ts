import express from "express";
import { posOrderController } from "../controllers";

const router = express.Router();

router.get("/all", posOrderController.getAllPosOrder);
router.get("/hold", posOrderController.getShortHoldOrders);
router.get("/dropdown", posOrderController.posOrderDropDown);
router.post("/add", posOrderController.addPosOrder);
router.put("/edit", posOrderController.editPosOrder);

router.get("/customer/:id", posOrderController.getCustomerPosDetails);
router.put("/release", posOrderController.releasePosOrder);
router.get("/festival-tags", posOrderController.getFestivalTags);
router.get("/festival-events", posOrderController.getFestivalEvents);
router.post("/festival-event", posOrderController.createFestivalEvent);
router.delete("/festival-event/:id", posOrderController.deleteFestivalEvent);
router.get("/festival-analytics", posOrderController.festivalAnalytics);

router.get("/kot/orders", posOrderController.getKotOrders);
router.put("/kot/status/:id", posOrderController.updateKotStatus);
router.put("/kot/item-status/:id", posOrderController.updateKotItemStatus);

router.delete("/:id", posOrderController.deletePosOrder);
router.get("/:id", posOrderController.getOnePosOrder);

export const posOrderRouter = router;
