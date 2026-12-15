export const translations = {
  title: 'מערכת ניהול הזמנות',
  subtitle: 'חפש הזמנה לפי מספר',
  // searchPlaceholder: 'הזן מספר הזמנה...',
  orderNumber: 'הזמנה ',
  orderedOn: 'הוזמן ',
  customerDetails: 'פרטי לקוח',
  shippingAddress: 'כתובת למשלוח',
  shippingMethod: 'שיטת משלוח',
  orderItems: 'פריטים בהזמנה',
  picking: {
    route: 'לפי מסלול ליקוט',
    checkLocation: 'מיקום לבדיקה',
    addon: 'תוספת לצרף לחבילה',
    addonOf: 'נבחרה עם',
    addons: 'תוספות לצרף',
    primaryShelf: 'מדף ליקוט',
    otherShelves: 'מדפים נוספים',
    overflow: 'עודפים',
  },
  quantity: 'כמות',
  highQuantity: 'כמות גבוהה',
  shipping: 'משלוח',
  paymentMethod: 'אמצעי תשלום',
  total: 'סה״כ',
  cancel: 'ביטול',
  confirm: 'אישור',
  localPickupNotice: 'שים לב, הזמנה #{orderId} מיועדת לאיסוף עצמי',
  customerNote: 'הערות לקוח',
  
  roles: {
    customer: 'לקוח רשום',
    guest: 'לקוח מזדמן',
    wholesale_customer: 'לקוח VIP',
    administrator: 'מנהל',
    shop_manager: 'מנהל חנות',
  },


  
  orderStatus: {
    's3-packed': 'נארז וממתין לשליח',
    processing: 'בטיפול',
    completed: 'הושלם',
    fulfilled: 'הושלם',
    cancelled: 'בוטל',
    refunded: 'זוכה',
    failed: 'נכשל',
    pending: 'בטיפול',
    'on-hold': 'בהמתנה',
  },
  
  deliveryOptions: {
    open: 'פתיחת משלוח',
    title: 'בחר חברת משלוחים',
    mahirLi: 'מהיר לי',
    cargo: 'Cargo',
    sale4u: 'Sale4U'
  },
  
  actions: {
    openOrder: 'פתח הזמנה',
    complete: 'סיום',
    contactWhatsapp: 'צור קשר בוואטסאפ',
    contactEmail: 'שלח אימייל'
  },
  
  orderNotes: {
    placeholders: {
      private: "הוסף הערה פנימית...",
      customer: "עדכון ללקוח במייל...",
      // whatsapp: "ה WhatsApp ישלח מליקוטיל, כדי לקבל תשובה מהלקוח יש לצרף מס׳ עסקי."
      whatsapp: "הכנס הודעת ווטסאפ ללקוח..."
    },
    title: 'הערות להזמנה',
    placeholder: 'הוסף הערה חדשה...',
    noNotes: 'אין הערות להזמנה זו',
    addSuccess: 'הערה נוספה בהצלחה',
    whatsappSuccess: 'ווטסאפ נשלח בהצלחה',
    addError: 'שגיאה בהוספת ההערה',
    types: {
      private: 'הערה פנימית',
      customer: 'הערה ללקוח'
    }
  }
} as const;
