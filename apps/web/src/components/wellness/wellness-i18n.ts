import type { DeviceConnectionState, WellnessDataCompleteness } from '@nasj/contracts';

export type WellnessLocale = 'fr' | 'ar' | 'en';

export interface WellnessCopy {
  dir: 'ltr' | 'rtl';
  langLabel: string;
  pageTitle: string;
  pageSubtitle: string;
  privacyNotice: string;
  simulatedBannerTitle: string;
  simulatedBannerBody: string;
  dateLabel: string;
  previousDay: string;
  nextDay: string;
  loadingLabel: string;
  retryLabel: string;
  unauthorizedTitle: string;
  unauthorizedBody: string;
  errorTitle: string;
  errorBody: string;
  emptyDayTitle: string;
  emptyDayBody: string;
  dailySectionTitle: string;
  coverageLabel: string;
  coverageUnavailableLabel: string;
  remindersLabel: string;
  reminderHistoryTitle: string;
  noReminderHistory: string;
  reminderEventLabels: Record<
    'reminder_issued' | 'reminder_acknowledged' | 'reminder_snoozed' | 'reminder_dismissed',
    string
  >;
  acknowledgedLabel: string;
  confirmedRestLabel: string;
  confirmedRestHint: string;
  dismissedLabel: string;
  snoozedLabel: string;
  syncStatusLabel: string;
  dedupNoticeLabel: string;
  completenessLabels: Record<WellnessDataCompleteness, string>;
  completenessDescriptions: Record<WellnessDataCompleteness, string>;
  weeklySectionTitle: string;
  weeklySubtitle: string;
  weeklyCoverageAvg: string;
  weeklyConfirmedRestTotal: string;
  weeklyRemindersTotal: string;
  weeklyDaysWithDataLabel: string;
  weeklyPartialNotice: string;
  deviceSectionTitle: string;
  deviceConnectionLabel: string;
  devicePendingEventsLabel: string;
  deviceSyncLabel: string;
  deviceProvenanceLabel: string;
  devicePhysicalIngestionLabel: string;
  devicePhysicalDisabledValue: string;
  deviceListTitle: string;
  simulatorSourceLabel: string;
  physicalSourceLabel: string;
  lastSequenceLabel: string;
  unpairLabel: string;
  rotateCredentialLabel: string;
  markLostLabel: string;
  rotatedCredentialHint: string;
  noDeviceLabel: string;
  createPairingChallengeLabel: string;
  pairingChallengeHint: string;
  personalDataTitle: string;
  personalDataHint: string;
  exportDataLabel: string;
  deleteDataLabel: string;
  deleteDataConfirmation: string;
  deviceStates: Record<DeviceConnectionState, string>;
  settingsSectionTitle: string;
  settingsSavedToast: string;
  settingsSaveButton: string;
  settingsSavingButton: string;
  reminderIntervalLabel: string;
  restResetLabel: string;
  cooldownLabel: string;
  minutesUnit: string;
  secondsUnit: string;
  syncNoteText: string;
  consentSectionTitle: string;
  consentSectionHint: string;
  consentSummaryAccessLabel: string;
  consentSummaryAccessHint: string;
  consentCollectionLabel: string;
  consentCollectionHint: string;
  consentSyncLabel: string;
  consentSyncHint: string;
  consentResearchLabel: string;
  consentResearchHint: string;
  physicalTelemetryBlockedTitle: string;
  physicalTelemetryBlockedBody: string;
  kumoSectionTitle: string;
  kumoResearchNotice: string;
  kumoModelAvailable: string;
  kumoModelUnavailable: string;
  kumoModelVerified: string;
  kumoModelUnverified: string;
  kumoServiceUnavailable: string;
}

export const WELLNESS_COPY: Record<WellnessLocale, WellnessCopy> = {
  fr: {
    dir: 'ltr',
    langLabel: 'Français',
    pageTitle: 'Espace bien-être personnel',
    pageSubtitle:
      'Aperçu privé de vos pauses, confirmations de repos et rappels — visible uniquement par vous.',
    privacyNotice:
      'Données strictement personnelles : aucune donnée biométrique ou de bien-être n’est partagée avec les acheteurs, coordinateurs ou administrateurs.',
    simulatedBannerTitle: 'Mode démonstration simulé (SIMULATED)',
    simulatedBannerBody:
      'Les données affichées ont été reçues par le canal authentifié du simulateur. Les mesures d’un bracelet physique restent désactivées.',
    dateLabel: 'Journée sélectionnée (Africa/Tunis)',
    previousDay: 'Jour précédent',
    nextDay: 'Jour suivant',
    loadingLabel: 'Chargement de votre résumé personnel…',
    retryLabel: 'Réessayer',
    unauthorizedTitle: 'Accès réservé au compte personnel',
    unauthorizedBody:
      'Cet espace est strictement réservé au titulaire du compte personnel et n’est pas accessible depuis un compte administrateur ou tiers.',
    errorTitle: 'Impossible de charger le résumé',
    errorBody: 'Le service de résumé personnel est momentanément indisponible.',
    emptyDayTitle: 'Aucune donnée enregistrée pour cette journée',
    emptyDayBody:
      'Aucune séquence de port ou de rappel n’a été reçue pour cette date. Cela est normal lorsque l’appareil n’est pas porté.',
    dailySectionTitle: 'Résumé de la journée',
    coverageLabel: 'Couverture capteur détectée',
    coverageUnavailableLabel: 'Non disponible',
    remindersLabel: 'Rappels de pause affichés',
    reminderHistoryTitle: 'Historique des rappels',
    noReminderHistory: 'Aucun rappel enregistré pour cette journée.',
    reminderEventLabels: {
      reminder_issued: 'Rappel affiché',
      reminder_acknowledged: 'Rappel confirmé',
      reminder_snoozed: 'Rappel reporté',
      reminder_dismissed: 'Rappel ignoré',
    },
    acknowledgedLabel: 'Rappels acquittés',
    confirmedRestLabel: 'Pauses repos confirmées',
    confirmedRestHint: 'Basé uniquement sur vos confirmations explicites de repos.',
    dismissedLabel: 'Ignorés',
    snoozedLabel: 'Reportés',
    syncStatusLabel: 'Synchronisation',
    dedupNoticeLabel: 'Doublons ignorés / conflits isolés',
    completenessLabels: {
      complete: 'Journée complète',
      partial: 'Journée partielle',
      no_reminders: 'Port détecté sans rappel',
      insufficient_data: 'Données insuffisantes',
    },
    completenessDescriptions: {
      complete: 'Couverture suffisante et cycle de rappels observé sur la journée.',
      partial: 'Couverture partielle ou activité limitée au cours de la journée.',
      no_reminders: 'Période de port enregistrée sans événement de rappel.',
      insufficient_data: 'Aucune période de port fiable enregistrée pour cette date.',
    },
    weeklySectionTitle: 'Aperçu sur 7 jours',
    weeklySubtitle: 'Évolution quotidienne sans comparaison ni classement.',
    weeklyCoverageAvg: 'Couverture moyenne',
    weeklyConfirmedRestTotal: 'Pauses confirmées (7 j)',
    weeklyRemindersTotal: 'Rappels affichés (7 j)',
    weeklyDaysWithDataLabel: 'Jours avec données',
    weeklyPartialNotice: 'Semaine partielle : certains jours ne contiennent pas encore de données.',
    deviceSectionTitle: 'État de l’appareil',
    deviceConnectionLabel: 'État de connexion',
    devicePendingEventsLabel: 'Événements en attente',
    deviceSyncLabel: 'Dernière synchronisation',
    deviceProvenanceLabel: 'Provenance',
    devicePhysicalIngestionLabel: 'Ingestion physique',
    devicePhysicalDisabledValue: 'Désactivée (503)',
    deviceListTitle: 'Appareils liés',
    simulatorSourceLabel: 'simulateur',
    physicalSourceLabel: 'bracelet',
    lastSequenceLabel: 'Dernière séquence',
    unpairLabel: 'Dissocier',
    rotateCredentialLabel: 'Renouveler le secret',
    markLostLabel: 'Signaler perdu',
    rotatedCredentialHint:
      'Ce nouveau secret ne sera affiché qu’ici. Remplacez-le dans le simulateur.',
    noDeviceLabel: 'Aucun appareil lié.',
    createPairingChallengeLabel: 'Créer un code d’appairage',
    pairingChallengeHint:
      'Code valable dix minutes. Saisissez-le dans le simulateur pour lier cet appareil.',
    personalDataTitle: 'Vos données personnelles',
    personalDataHint:
      'L’export est privé. La suppression révoque les appareils et efface les événements et résumés.',
    exportDataLabel: 'Exporter mes données',
    deleteDataLabel: 'Supprimer mes données',
    deleteDataConfirmation:
      'Supprimer définitivement vos événements et résumés de bien-être ? Cette action ne peut pas être annulée.',
    deviceStates: {
      not_linked: 'Aucun appareil physique appairé',
      connected: 'Connecté',
      disconnected: 'Déconnecté',
      sync_pending: 'Synchronisation en attente',
      data_unavailable: 'Données indisponibles',
      demonstration_mode: 'Mode démonstration simulé',
    },
    settingsSectionTitle: 'Préférences de rappel',
    settingsSavedToast: 'Préférences enregistrées.',
    settingsSaveButton: 'Enregistrer les préférences',
    settingsSavingButton: 'Enregistrement…',
    reminderIntervalLabel: 'Intervalle minimal entre rappels',
    restResetLabel: 'Durée de repos pour réinitialisation',
    cooldownLabel: 'Délai de pause après rappel',
    minutesUnit: 'min',
    secondsUnit: 's',
    syncNoteText:
      'Ces préférences sont enregistrées dans votre compte ; la synchronisation des appareils dépend d’un consentement distinct.',
    consentSectionTitle: 'Consentements distincts',
    consentSectionHint: 'Chaque autorisation est indépendante et peut être modifiée à tout moment.',
    consentSummaryAccessLabel: 'Afficher mes résumés quotidiens simulés',
    consentSummaryAccessHint: 'Actif pour votre compte personnel ; n’ouvre aucun accès aux tiers.',
    consentCollectionLabel: 'Collecte future d’appareil physique (désactivée)',
    consentCollectionHint:
      'Préférence anticipée uniquement ; aucune collecte matérielle n’est active.',
    consentSyncLabel: 'Synchronisation future des préférences vers le bracelet',
    consentSyncHint: 'Reste inactive tant qu’aucun bracelet physique n’est appairé.',
    consentResearchLabel: 'Participation volontaire à la recherche (opt-in séparé)',
    consentResearchHint: 'Optionnel et indépendant de l’utilisation de votre espace personnel.',
    physicalTelemetryBlockedTitle: 'Ingestion physique désactivée (503)',
    physicalTelemetryBlockedBody:
      'L’envoi de données depuis un bracelet physique est bloqué tant que la politique de rétention et le matériel qualifié ne sont pas validés.',
    kumoSectionTitle: 'État du modèle Kumo',
    kumoResearchNotice:
      'Recherche uniquement. Le modèle n’a pas satisfait les critères de qualification et ne produit aucun résultat destiné à votre bien-être.',
    kumoModelAvailable: 'Checkpoint présent sur le backend IA',
    kumoModelUnavailable: 'Checkpoint absent du backend IA',
    kumoModelVerified: 'Empreinte du checkpoint vérifiée',
    kumoModelUnverified: 'Empreinte du checkpoint non vérifiée',
    kumoServiceUnavailable: 'Backend IA non connecté',
  },
  ar: {
    dir: 'rtl',
    langLabel: 'العربية',
    pageTitle: 'مساحة العافية الشخصية',
    pageSubtitle: 'نظرة خاصة على فترات الراحة وتأكيدات الاستراحة والتنبيهات — مرئية لك وحدك.',
    privacyNotice:
      'بيانات شخصية بالكامل: لا تتم مشاركة أي بيانات حيوية أو متعلقة بالعافية مع المشترين أو المنسقين أو المشرفين.',
    simulatedBannerTitle: 'وضع المحاكاة التجريبي (SIMULATED)',
    simulatedBannerBody:
      'وصلت البيانات المعروضة عبر قناة المحاكي الموثّقة. تبقى بيانات السوار الفعلي معطّلة.',
    dateLabel: 'اليوم المحدد (Africa/Tunis)',
    previousDay: 'اليوم السابق',
    nextDay: 'اليوم التالي',
    loadingLabel: 'جارٍ تحميل ملخصك الشخصي…',
    retryLabel: 'إعادة المحاولة',
    unauthorizedTitle: 'الوصول مقتصر على الحساب الشخصي',
    unauthorizedBody:
      'هذه المساحة مخصصة لصاحب الحساب الشخصي فقط ولا يمكن الوصول إليها من حساب إداري أو طرف ثالث.',
    errorTitle: 'تعذّر تحميل الملخص',
    errorBody: 'خدمة الملخص الشخصي غير متاحة مؤقتاً.',
    emptyDayTitle: 'لا توجد بيانات مسجّلة لهذا اليوم',
    emptyDayBody:
      'لم يتم تسجيل فترات ارتداء أو تنبيهات في هذا التاريخ. هذا طبيعي عندما لا يكون الجهاز قيد الارتداء.',
    dailySectionTitle: 'ملخص اليوم',
    coverageLabel: 'تغطية المستشعر المرصودة',
    coverageUnavailableLabel: 'غير متاحة',
    remindersLabel: 'تنبيهات الاستراحة المعروضة',
    reminderHistoryTitle: 'سجل التنبيهات',
    noReminderHistory: 'لا توجد تنبيهات مسجلة لهذا اليوم.',
    reminderEventLabels: {
      reminder_issued: 'تم عرض التنبيه',
      reminder_acknowledged: 'تم تأكيد التنبيه',
      reminder_snoozed: 'تم تأجيل التنبيه',
      reminder_dismissed: 'تم تجاهل التنبيه',
    },
    acknowledgedLabel: 'تنبيهات مؤكدة الاستلام',
    confirmedRestLabel: 'فترات الراحة المؤكدة',
    confirmedRestHint: 'تُحتسب فقط عند تأكيدك الصريح لأخذ استراحة.',
    dismissedLabel: 'متجاهَلة',
    snoozedLabel: 'مؤجَّلة',
    syncStatusLabel: 'حالة المزامنة',
    dedupNoticeLabel: 'تكرارات متجاهَلة / تعارضات معزولة',
    completenessLabels: {
      complete: 'يوم مكتمل',
      partial: 'بيانات جزئية',
      no_reminders: 'ارتداء دون تنبيهات',
      insufficient_data: 'بيانات غير كافية',
    },
    completenessDescriptions: {
      complete: 'تغطية كافية مع رصد دورة التنبيهات خلال اليوم.',
      partial: 'تغطية جزئية أو نشاط محدود خلال اليوم.',
      no_reminders: 'تم تسجيل ارتداء للجهاز دون أحداث تنبيه.',
      insufficient_data: 'لا توجد فترة ارتداء موثوقة مسجّلة لهذا التاريخ.',
    },
    weeklySectionTitle: 'نظرة على 7 أيام',
    weeklySubtitle: 'متابعة يومية هادئة دون مقارنة أو تصنيف.',
    weeklyCoverageAvg: 'متوسط التغطية',
    weeklyConfirmedRestTotal: 'الراحات المؤكدة (7 أيام)',
    weeklyRemindersTotal: 'التنبيهات المعروضة (7 أيام)',
    weeklyDaysWithDataLabel: 'أيام تحتوي على بيانات',
    weeklyPartialNotice: 'أسبوع جزئي: بعض الأيام لا تحتوي بعد على بيانات.',
    deviceSectionTitle: 'حالة الجهاز',
    deviceConnectionLabel: 'حالة الاتصال',
    devicePendingEventsLabel: 'أحداث قيد الانتظار',
    deviceSyncLabel: 'آخر مزامنة',
    deviceProvenanceLabel: 'المصدر',
    devicePhysicalIngestionLabel: 'استقبال السوار الفعلي',
    devicePhysicalDisabledValue: 'معطّل (503)',
    deviceListTitle: 'الأجهزة المرتبطة',
    simulatorSourceLabel: 'محاكي',
    physicalSourceLabel: 'سوار',
    lastSequenceLabel: 'آخر تسلسل',
    unpairLabel: 'إلغاء الربط',
    rotateCredentialLabel: 'تجديد بيانات الاعتماد',
    markLostLabel: 'الإبلاغ عن الفقدان',
    rotatedCredentialHint: 'سيظهر السر الجديد هنا مرة واحدة فقط. حدّث المحاكي به.',
    noDeviceLabel: 'لا يوجد جهاز مرتبط.',
    createPairingChallengeLabel: 'إنشاء رمز اقتران',
    pairingChallengeHint: 'الرمز صالح لعشر دقائق. أدخله في المحاكي لربط الجهاز.',
    personalDataTitle: 'بياناتك الشخصية',
    personalDataHint: 'التصدير خاص بك. الحذف يلغي ربط الأجهزة ويمسح الأحداث والملخصات.',
    exportDataLabel: 'تصدير بياناتي',
    deleteDataLabel: 'حذف بياناتي',
    deleteDataConfirmation: 'هل تريد حذف أحداث وملخصات العافية نهائياً؟ لا يمكن التراجع عن ذلك.',
    deviceStates: {
      not_linked: 'لا يوجد جهاز فعلي مقترن',
      connected: 'متصل',
      disconnected: 'غير متصل',
      sync_pending: 'المزامنة قيد الانتظار',
      data_unavailable: 'البيانات غير متاحة',
      demonstration_mode: 'وضع المحاكاة التجريبي',
    },
    settingsSectionTitle: 'تفضيلات التنبيه',
    settingsSavedToast: 'تم حفظ التفضيلات.',
    settingsSaveButton: 'حفظ التفضيلات',
    settingsSavingButton: 'جارٍ الحفظ…',
    reminderIntervalLabel: 'الفاصل الأدنى بين التنبيهات',
    restResetLabel: 'مدة الراحة لإعادة التعيين',
    cooldownLabel: 'فترة التهدئة بعد التنبيه',
    minutesUnit: 'د',
    secondsUnit: 'ث',
    syncNoteText: 'تُحفظ هذه التفضيلات في حسابك؛ وتعتمد مزامنة الجهاز على موافقة منفصلة.',
    consentSectionTitle: 'موافقات منفصلة',
    consentSectionHint: 'كل إذن مستقل ويمكن تعديله في أي وقت.',
    consentSummaryAccessLabel: 'عرض ملخصاتي اليومية المحاكاة',
    consentSummaryAccessHint: 'مفعل لحسابك الشخصي فقط دون أي وصول لأطراف أخرى.',
    consentCollectionLabel: 'جمع بيانات الجهاز الفعلي مستقبلاً (معطّل)',
    consentCollectionHint: 'تفضيل مسبق فقط؛ لا يوجد جمع فعلي من الأجهزة حالياً.',
    consentSyncLabel: 'مزامنة التفضيلات مستقبلاً مع السوار',
    consentSyncHint: 'تبقى غير نشطة ما دام لا يوجد سوار فعلي مقترن.',
    consentResearchLabel: 'المشاركة الطوعية في البحث (موافقة منفصلة)',
    consentResearchHint: 'اختيارية ومستقلة عن استخدام مساحتك الشخصية.',
    physicalTelemetryBlockedTitle: 'استقبال بيانات السوار الفعلي معطّل (503)',
    physicalTelemetryBlockedBody:
      'يبقى إرسال البيانات من أي سوار فعلي محجوباً حتى اعتماد سياسة الاحتفاظ بالبيانات وتأهيل العتاد.',
    kumoSectionTitle: 'حالة نموذج Kumo',
    kumoResearchNotice: 'للبحث فقط. لم يجتز النموذج معايير التأهيل ولا ينتج نتائج مخصصة للعافية.',
    kumoModelAvailable: 'ملف النموذج موجود في خادم الذكاء الاصطناعي',
    kumoModelUnavailable: 'ملف النموذج غير موجود في خادم الذكاء الاصطناعي',
    kumoModelVerified: 'تم التحقق من بصمة ملف النموذج',
    kumoModelUnverified: 'لم يتم التحقق من بصمة ملف النموذج',
    kumoServiceUnavailable: 'خادم الذكاء الاصطناعي غير متصل',
  },
  en: {
    dir: 'ltr',
    langLabel: 'English',
    pageTitle: 'Personal wellness space',
    pageSubtitle:
      'Private overview of your rest breaks, confirmations, and break reminders — visible only to you.',
    privacyNotice:
      'Strictly personal data: no biometric or wellness information is shared with buyers, coordinators, or administrators.',
    simulatedBannerTitle: 'Simulated demonstration mode (SIMULATED)',
    simulatedBannerBody:
      'The displayed data arrived through the authenticated simulator channel. Physical wristband measurements remain disabled.',
    dateLabel: 'Selected date (Africa/Tunis)',
    previousDay: 'Previous day',
    nextDay: 'Next day',
    loadingLabel: 'Loading your personal summary…',
    retryLabel: 'Retry',
    unauthorizedTitle: 'Personal account access only',
    unauthorizedBody:
      'This space is strictly reserved for the personal account holder and cannot be opened by administrators or third parties.',
    errorTitle: 'Unable to load summary',
    errorBody: 'The personal summary service is temporarily unavailable.',
    emptyDayTitle: 'No activity recorded for this day',
    emptyDayBody:
      'No wear intervals or reminders were received for this date. This is expected when the device is unworn.',
    dailySectionTitle: 'Daily summary',
    coverageLabel: 'Detected sensor coverage',
    coverageUnavailableLabel: 'Unavailable',
    remindersLabel: 'Break reminders shown',
    reminderHistoryTitle: 'Reminder history',
    noReminderHistory: 'No reminders recorded for this day.',
    reminderEventLabels: {
      reminder_issued: 'Reminder shown',
      reminder_acknowledged: 'Reminder acknowledged',
      reminder_snoozed: 'Reminder snoozed',
      reminder_dismissed: 'Reminder dismissed',
    },
    acknowledgedLabel: 'Acknowledged reminders',
    confirmedRestLabel: 'Confirmed rest breaks',
    confirmedRestHint: 'Counted only from your explicit rest confirmations.',
    dismissedLabel: 'Dismissed',
    snoozedLabel: 'Snoozed',
    syncStatusLabel: 'Sync status',
    dedupNoticeLabel: 'Duplicates ignored / quarantined conflicts',
    completenessLabels: {
      complete: 'Complete day',
      partial: 'Partial coverage',
      no_reminders: 'Worn without reminders',
      insufficient_data: 'Insufficient data',
    },
    completenessDescriptions: {
      complete: 'Sufficient wear coverage and reminder lifecycle observed for the day.',
      partial: 'Partial wear coverage or limited activity observed during the day.',
      no_reminders: 'Wear interval recorded without reminder events.',
      insufficient_data: 'No reliable wear coverage recorded for this date.',
    },
    weeklySectionTitle: '7-day overview',
    weeklySubtitle: 'Calm daily rhythm with no comparisons or rankings.',
    weeklyCoverageAvg: 'Average coverage',
    weeklyConfirmedRestTotal: 'Confirmed rests (7d)',
    weeklyRemindersTotal: 'Reminders shown (7d)',
    weeklyDaysWithDataLabel: 'Days with data',
    weeklyPartialNotice: 'Partial week: some days do not yet contain recorded events.',
    deviceSectionTitle: 'Device status',
    deviceConnectionLabel: 'Connection state',
    devicePendingEventsLabel: 'Pending events',
    deviceSyncLabel: 'Last sync',
    deviceProvenanceLabel: 'Provenance',
    devicePhysicalIngestionLabel: 'Physical ingestion',
    devicePhysicalDisabledValue: 'Disabled (503)',
    deviceListTitle: 'Linked devices',
    simulatorSourceLabel: 'simulator',
    physicalSourceLabel: 'wristband',
    lastSequenceLabel: 'Last sequence',
    unpairLabel: 'Unpair',
    rotateCredentialLabel: 'Rotate credential',
    markLostLabel: 'Mark lost',
    rotatedCredentialHint: 'This new secret is shown only here. Replace it in the simulator.',
    noDeviceLabel: 'No device is linked.',
    createPairingChallengeLabel: 'Create pairing code',
    pairingChallengeHint:
      'This code expires in ten minutes. Enter it in the simulator to link the device.',
    personalDataTitle: 'Your personal data',
    personalDataHint:
      'Exports are private. Deletion revokes devices and erases events and summaries.',
    exportDataLabel: 'Export my data',
    deleteDataLabel: 'Delete my data',
    deleteDataConfirmation:
      'Permanently delete your wellness events and summaries? This cannot be undone.',
    deviceStates: {
      not_linked: 'No physical device paired',
      connected: 'Connected',
      disconnected: 'Disconnected',
      sync_pending: 'Sync pending',
      data_unavailable: 'Data unavailable',
      demonstration_mode: 'Simulated demonstration mode',
    },
    settingsSectionTitle: 'Reminder preferences',
    settingsSavedToast: 'Preferences saved.',
    settingsSaveButton: 'Save preferences',
    settingsSavingButton: 'Saving…',
    reminderIntervalLabel: 'Minimum interval between reminders',
    restResetLabel: 'Rest duration for reset',
    cooldownLabel: 'Post-reminder cooldown',
    minutesUnit: 'min',
    secondsUnit: 's',
    syncNoteText:
      'These preferences are stored in your account; device synchronization has separate consent.',
    consentSectionTitle: 'Separate consents',
    consentSectionHint: 'Each permission is independent and can be changed at any time.',
    consentSummaryAccessLabel: 'Display my simulated daily summaries',
    consentSummaryAccessHint:
      'Active for your personal account only; grants no access to third parties.',
    consentCollectionLabel: 'Future physical device collection (disabled)',
    consentCollectionHint: 'Advance preference only; no hardware collection is active.',
    consentSyncLabel: 'Future preference sync to wristband',
    consentSyncHint: 'Remains inactive until a physical wristband is paired.',
    consentResearchLabel: 'Voluntary research opt-in (separate consent)',
    consentResearchHint: 'Optional and independent from using your personal wellness space.',
    physicalTelemetryBlockedTitle: 'Physical device ingestion disabled (503)',
    physicalTelemetryBlockedBody:
      'Physical wristband telemetry remains blocked until data retention governance and qualified hardware are approved.',
    kumoSectionTitle: 'Kumo model status',
    kumoResearchNotice:
      'Research only. The model has not passed qualification and does not produce wearer facing wellness results.',
    kumoModelAvailable: 'Checkpoint present on AI backend',
    kumoModelUnavailable: 'Checkpoint missing from AI backend',
    kumoModelVerified: 'Checkpoint digest verified',
    kumoModelUnverified: 'Checkpoint digest not verified',
    kumoServiceUnavailable: 'AI backend not connected',
  },
};

export function formatCoveragePercent(
  coverage: number | null | undefined,
  copy: WellnessCopy,
): string {
  if (coverage === null || coverage === undefined || Number.isNaN(coverage)) {
    return copy.coverageUnavailableLabel;
  }
  return `${Math.round(coverage * 100)}%`;
}

export function formatDurationFromMs(ms: number, copy: WellnessCopy): string {
  const safeSeconds = Math.max(0, Math.round(ms / 1000));
  if (safeSeconds < 60) {
    return `${safeSeconds} ${copy.secondsUnit}`;
  }
  const mins = Math.round(safeSeconds / 60);
  return `${mins} ${copy.minutesUnit}`;
}

export function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

export function getWellnessCopy(locale: WellnessLocale): WellnessCopy {
  return WELLNESS_COPY[locale] ?? WELLNESS_COPY.fr;
}
