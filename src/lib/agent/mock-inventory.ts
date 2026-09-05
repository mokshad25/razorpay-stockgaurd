export interface InventoryItem {
  sku: string;
  stock: number;
  threshold: number;
  vendor: string;
  unitCostPaise: number;
}

/** Synthetic inventory snapshot used to drive the reorder-planning agent. */
export const mockInventory: InventoryItem[] = [
  { sku: "USB-C Cable 2m", stock: 5, threshold: 20, vendor: "vendor-alpha", unitCostPaise: 15000 },
  { sku: "65W Charger", stock: 8, threshold: 15, vendor: "vendor-alpha", unitCostPaise: 80000 },
  { sku: "Wireless Mouse", stock: 3, threshold: 10, vendor: "vendor-beta", unitCostPaise: 60000 },
  { sku: "Phone Case", stock: 2, threshold: 8, vendor: "vendor-gamma", unitCostPaise: 25000 },
  { sku: "Laptop Stand", stock: 25, threshold: 10, vendor: "vendor-alpha", unitCostPaise: 90000 },
  { sku: "Mechanical Keyboard", stock: 40, threshold: 15, vendor: "vendor-delta", unitCostPaise: 350000 },
  { sku: "USB Hub", stock: 6, threshold: 12, vendor: "vendor-delta", unitCostPaise: 45000 },
  { sku: "Laptop Bag", stock: 4, threshold: 10, vendor: "vendor-alpha", unitCostPaise: 120000 },
];
