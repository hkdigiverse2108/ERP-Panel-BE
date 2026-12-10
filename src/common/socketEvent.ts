export const SOCKET_EVENTS = {
  NOTIFICATION_NEW: "notification:new",
  STOCK_TRANSFER: "stock:transfer",
  STOCK_EXPIRED: "stock:expired",
  STOCK_LOW: "stock:low",
  STOCK_OUT: "stock:out",
  ORDER_DUE_ALERT: "order:due_alert",
} as const;

export const SOCKET_TYPE = {
  STOCK_TRANSFER: "stockTransfer",
  STOCK: "stock",
  ORDER: "order",
  SALES_ORDER: "salesOrder",
};
