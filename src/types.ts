export interface Tenant {
  tenantId: string;
  name: string;
  companyEmail: string;
  plan: 'Basic' | 'Pro' | 'Enterprise';
  status: 'Active' | 'Suspended';
  maxMachines: number;
  createdAt: string;
  balance: number;
  tillNumber?: string;
  consumerKey?: string;
  consumerSecret?: string;
  shortCode?: string;
  passKey?: string;
  saasTransactionsCount?: number;
  totalTransactionsCount?: number;
  saasFeesPaid?: number;
}

export interface User {
  id?: string;
  email: string;
  name: string;
  firstName?: string;
  lastName?: string;
  phoneNumber?: string;
  role: 'admin' | 'operator' | 'attendant';
  tenantId?: string;
  assignedMachineIds?: string[];
}

export interface Machine {
  machineId: string;
  name: string;
  location: string;
  town?: string;
  zone?: string;
  latitude?: number | null;
  longitude?: number | null;
  serviceRadiusKm?: number;
  status: 'online' | 'offline';
  lastHeartbeat: string;
  capacity: number;
  stock: number;
  productType: 'milk' | 'yoghurt' | 'water' | 'oil' | 'fuel';
  pricePerLitre: number;
  lowStockLimit?: number;
  isDisabled?: boolean;
  tenantId?: string;
}

export interface Transaction {
  transactionId: string;
  mpesaReceiptNumber?: string;
  machineId: string;
  phoneNumber: string;
  amount: number;
  paymentMethod?: 'MPESA' | 'RFID_CASH' | 'CASH_ATTENDANT' | 'LOYALTY_POINTS';
  rfidCardUid?: string;
  status: 'REQUESTED' | 'PENDING' | 'PAID' | 'DISPENSED' | 'COMPLETED' | 'FAILED';
  mlDispensed: number;
  dispensePin?: string;
  isPinRedeemed?: boolean;
  dispensedVia?: 'KEYPAD' | 'WHATSAPP_POUR' | 'DIRECT' | 'RFID_TAP' | 'ATTENDANT';
  dispensedBy?: string;
  completedAt?: string;
  pointsRedeemed?: number;
  discountAmount?: number;
  errorReason?: string;
  createdAt: string;
  updatedAt: string;
  CheckoutRequestID?: string;
  MerchantRequestID?: string;
  tenantId?: string;
}

export interface SystemLog {
  timestamp: string;
  type: 'MQTT' | 'PAYMENT' | 'MACHINE' | 'AUTH' | 'SYSTEM';
  severity: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  machineId?: string;
  transactionId?: string;
  tenantId?: string;
}

export interface DashboardStats {
  totalSalesToday: number;
  totalLifetimeRevenue: number;
  totalLitresDispensed: number;
  activeMachines: number;
  offlineMachines: number;
  alertsCount: number;
  hourlySalesChart: Array<{ hour: string; sales: number }>;
  machinePerformance: Array<{
    machineId: string;
    name: string;
    revenue: number;
    volumeDispensed: number;
    stockPercent: number;
  }>;
  lowStockAlerts: Array<{
    machineId: string;
    name: string;
    stock: number;
    capacity: number;
  }>;
  saasTransactionsCount?: number;
  totalTransactionsCount?: number;
  saasFeesCollected?: number;
  prepaidWalletBalance?: number;
}

export interface Customer {
  phoneNumber: string;
  name?: string;
  firstName?: string;
  lastName?: string;
  pointsBalance: number;
  totalSpent: number;
  totalLitres: number;
  lastPurchaseDate?: string;
  createdAt: string;
  tenantId?: string;
  notes?: string;
  lastFollowUpDate?: string;
  followUpCount?: number;
  isDormant?: boolean;
}

export interface LoyaltyLog {
  logId: string;
  phoneNumber: string;
  type: 'EARN' | 'REDEEM' | 'BONUS_FOLLOWUP' | 'ADMIN_ADJUST';
  points: number;
  balanceAfter: number;
  reason: string;
  transactionId?: string;
  createdAt: string;
}

export interface WhatsAppMessageLog {
  messageId: string;
  phoneNumber: string;
  direction: 'INBOUND' | 'OUTBOUND';
  role: 'customer' | 'merchant' | 'admin';
  content: string;
  reply?: string;
  intent?: string;
  status: 'SENT' | 'DELIVERED' | 'FAILED' | 'RECEIVED';
  createdAt: string;
}

export interface WhatsAppConfig {
  pointsPerKes: number;
  redemptionKesPerPoint: number;
  dormantDaysThreshold: number;
  dormantBonusPoints: number;
  autoFollowUpEnabled: boolean;
  metaPhoneNumberId?: string;
  metaAccessToken?: string;
  metaVerifyToken?: string;
  metaWabaId?: string;
  twilioAccountSid?: string;
  twilioAuthToken?: string;
  twilioFromNumber?: string;
}

export interface RFIDCard {
  cardUid: string; // Hex tag UID e.g. "E2806892" or "A1B2C3D4"
  cardNumber?: string; // Human readable card number e.g. "KORA-8841"
  cardType: 'CUSTOMER' | 'MASTER_ATTENDANT';
  customerPhone?: string;
  customerName?: string;
  balance: number; // Prepaid cash balance in KES
  status: 'ACTIVE' | 'BLOCKED' | 'LOST';
  tenantId: string;
  assignedMachineId?: string;
  lastTappedAt?: string;
  totalDispensedLitres?: number;
  createdAt: string;
  notes?: string;
}

export interface RFIDTopUpLog {
  topUpId: string;
  cardUid: string;
  amount: number;
  paymentMethod: 'CASH' | 'MPESA';
  performedBy: string; // Attendant or operator name
  notes?: string;
  createdAt: string;
}

export interface MilkDeliveryLog {
  deliveryId: string;
  machineId: string;
  machineName?: string;
  litresAdded: number;
  previousStock: number;
  newStock: number;
  supplier?: string;
  notes?: string;
  recordedBy: string;
  tenantId: string;
  createdAt: string;
}
