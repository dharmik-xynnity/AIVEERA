import type { EmailTemplate, Locale } from "@/lib/types";
import { DEFAULT_EMAIL_TEMPLATES } from "@/lib/defaults";

interface Text {
  subject: string;
  body: string;
}

/** The AI credit email is created by a migration rather than by the seed. */
const AI_CREDITS_LOW: Text = {
  subject: "{{organization}} has used {{percent}}% of this month's AI credits",
  body: "Hi {{name}},\n\n{{organization}} has used {{used}} of {{limit}} AI credits this month ({{percent}}%). When they run out, AI features pause until {{resetDate}}.\n\nYou can buy a top-up or upgrade your plan at any time.\n\n[[Manage AI credits|{{link}}]]",
};

/** Billing emails, also created by a migration (016). */
const PLAN_RENEWAL_DUE: Text = {
  subject: "Your {{plan}} plan ends on {{endDate}}",
  body: "Hi {{name}},\n\nThe {{plan}} plan of {{organization}} is paid until {{endDate}} and does not renew by itself. After that date your features stay on until {{graceDate}}; then the organization moves to the free plan.\n\nRenew it to keep your features without a break.\n\n[[Renew plan|{{link}}]]",
};
const PAYMENT_RECEIPT: Text = {
  subject: "Receipt {{invoiceNumber}} from {{platformName}}",
  body: "Hi {{name}},\n\nThank you for your payment of {{amount}} for {{description}}.\n\nInvoice: {{invoiceNumber}}\nDate: {{date}}\n\n[[Download invoice|{{link}}]]",
};
/** PDF signing certificate reminder, created by a migration (023). */
const SIGNING_CERTIFICATE_EXPIRING: Text = {
  subject: "The PDF signing certificate of {{organization}} expires on {{expiresAt}}",
  body: "Hi {{name}},\n\nThe certificate that signs the certificate PDFs of {{organization}} ({{subject}}) expires on {{expiresAt}}, in {{days}} days.\n\nPDFs signed before then stay valid. After that date, new PDFs are signed with the {{platformName}} certificate until you upload a renewed one.\n\n[[Upload a new certificate|{{link}}]]",
};
/** Recipient portal links, created by a migration (028). Sent in the language of the page the link was asked from. */
const RECIPIENT_MAGIC_LINK: Text = {
  subject: "Your {{platformName}} sign-in link",
  body: "Hello,\n\nUse the button below to sign in and see every certificate issued to {{email}}.\n\n[[Sign in|{{link}}]]\n\nThis link works once and expires in {{minutes}} minutes. If you did not ask for it, you can ignore this email.",
};
const RECIPIENT_EMAIL_CLAIM: Text = {
  subject: "Confirm {{email}} for your {{platformName}} certificates",
  body: "Hello,\n\nThe {{platformName}} account {{accountEmail}} asked to add {{email}}, so that certificates issued to this address appear in that account. If this address already has its own account, the two can be merged.\n\n[[Review request|{{link}}]]\n\nOnly {{accountEmail}} can confirm it, while signed in. This link works once and expires in {{minutes}} minutes. If you did not ask for this, ignore this email: nothing changes.",
};
/** Approval before issuing (AV-75), created by a migration (029). */
const APPROVAL_REQUESTED: Text = {
  subject: "Approval needed: {{count}} certificate(s) for {{organization}}",
  body: "Hi {{name}},\n\n{{requester}} asked to issue {{count}} certificate(s) for {{organization}}: {{item}}.\n\nNothing is issued or emailed to recipients until someone approves it.\n\n[[Review approvals|{{link}}]]",
};
const APPROVAL_APPROVED: Text = {
  subject: "Approved: {{item}}",
  body: "Hi {{name}},\n\n{{approver}} approved {{count}} certificate(s) for {{organization}}: {{item}}. They are issued now.\n\nComment: {{comment}}\n\n[[Open|{{link}}]]",
};
const APPROVAL_REJECTED: Text = {
  subject: "Not approved: {{item}}",
  body: "Hi {{name}},\n\n{{approver}} rejected {{count}} certificate(s) for {{organization}}: {{item}}. They are back in draft, so you can change them and ask again.\n\nComment: {{comment}}\n\n[[Open|{{link}}]]",
};
const SIGNATURE_REQUESTED: Text = {
  subject: "Please sign {{count}} certificate(s) for {{organization}}",
  body: "Hi {{name}},\n\n{{count}} certificate(s) for {{organization}} need your signature as {{designation}}: {{item}}.\n\nThey are issued once every signatory has signed.\n\n[[Review and sign|{{link}}]]",
};
const SIGNATURE_REMINDER: Text = {
  subject: "Reminder: {{count}} certificate(s) wait for your signature",
  body: "Hi {{name}},\n\n{{count}} certificate(s) for {{organization}} still wait for your signature as {{designation}}: {{item}}.\n\nThe recipients get their certificates once every signatory has signed.\n\n[[Review and sign|{{link}}]]",
};
const MIGRATION_TEMPLATES: Record<string, Text> = {
  ai_credits_low: AI_CREDITS_LOW, plan_renewal_due: PLAN_RENEWAL_DUE, payment_receipt: PAYMENT_RECEIPT, signing_certificate_expiring: SIGNING_CERTIFICATE_EXPIRING,
  recipient_magic_link: RECIPIENT_MAGIC_LINK, recipient_email_claim: RECIPIENT_EMAIL_CLAIM,
  approval_requested: APPROVAL_REQUESTED, approval_approved: APPROVAL_APPROVED, approval_rejected: APPROVAL_REJECTED,
  signature_requested: SIGNATURE_REQUESTED, signature_reminder: SIGNATURE_REMINDER,
};

/**
 * Account emails in the language of the person who receives them. Certificate emails stay in the language of the
 * template: their recipients have no account and no stored language.
 */
export const EMAIL_TEXTS: Record<string, Record<Exclude<Locale, "en">, Text>> = {
  email_verification: {
    es: { subject: "Verifique su correo para {{platformName}}", body: "Hola, {{name}}:\n\n¡Le damos la bienvenida a {{platformName}}! Confirme su correo para activar su cuenta.\n\n[[Verificar correo|{{link}}]]\n\nEste enlace caduca en 24 horas. Si no creó una cuenta, ignore este mensaje." },
    fr: { subject: "Vérifiez votre e-mail pour {{platformName}}", body: "Bonjour {{name}},\n\nBienvenue sur {{platformName}} ! Confirmez votre adresse e-mail pour activer votre compte.\n\n[[Vérifier l'e-mail|{{link}}]]\n\nCe lien expire dans 24 heures. Si vous n'avez pas créé de compte, ignorez ce message." },
    hi: { subject: "{{platformName}} के लिए अपना ईमेल सत्यापित करें", body: "नमस्ते {{name}},\n\n{{platformName}} में आपका स्वागत है! खाता सक्रिय करने के लिए अपने ईमेल पते की पुष्टि करें।\n\n[[ईमेल सत्यापित करें|{{link}}]]\n\nयह लिंक 24 घंटे में समाप्त होगा। यदि आपने खाता नहीं बनाया है, तो इस संदेश को अनदेखा करें।" },
    gu: { subject: "{{platformName}} માટે તમારો ઇમેઇલ ચકાસો", body: "નમસ્તે {{name}},\n\n{{platformName}} માં તમારું સ્વાગત છે! ખાતું સક્રિય કરવા તમારા ઇમેઇલ સરનામાની ખાતરી કરો.\n\n[[ઇમેઇલ ચકાસો|{{link}}]]\n\nઆ લિંક 24 કલાકમાં પૂરી થશે. જો તમે ખાતું બનાવ્યું ન હોય, તો આ સંદેશ અવગણો." },
  },
  password_reset: {
    es: { subject: "Restablezca su contraseña de {{platformName}}", body: "Hola, {{name}}:\n\nRecibimos una solicitud para restablecer su contraseña. Use el botón para elegir una nueva.\n\n[[Restablecer contraseña|{{link}}]]\n\nEste enlace caduca en 1 hora. Si no lo solicitó, no tiene que hacer nada." },
    fr: { subject: "Réinitialisez votre mot de passe {{platformName}}", body: "Bonjour {{name}},\n\nNous avons reçu une demande de réinitialisation de votre mot de passe. Utilisez le bouton ci-dessous pour en choisir un nouveau.\n\n[[Réinitialiser le mot de passe|{{link}}]]\n\nCe lien expire dans 1 heure. Si vous n'êtes pas à l'origine de cette demande, aucune action n'est requise." },
    hi: { subject: "अपना {{platformName}} पासवर्ड रीसेट करें", body: "नमस्ते {{name}},\n\nहमें आपका पासवर्ड रीसेट करने का अनुरोध मिला है। नया पासवर्ड चुनने के लिए नीचे का बटन दबाएँ।\n\n[[पासवर्ड रीसेट करें|{{link}}]]\n\nयह लिंक 1 घंटे में समाप्त होगा। यदि आपने अनुरोध नहीं किया, तो कुछ करने की आवश्यकता नहीं है।" },
    gu: { subject: "તમારો {{platformName}} પાસવર્ડ રીસેટ કરો", body: "નમસ્તે {{name}},\n\nઅમને તમારો પાસવર્ડ રીસેટ કરવાની વિનંતી મળી છે. નવો પાસવર્ડ પસંદ કરવા નીચેનું બટન વાપરો.\n\n[[પાસવર્ડ રીસેટ કરો|{{link}}]]\n\nઆ લિંક 1 કલાકમાં પૂરી થશે. જો તમે વિનંતી કરી ન હોય, તો કંઈ કરવાની જરૂર નથી." },
  },
  staff_invite: {
    es: { subject: "{{inviter}} le invitó a {{organization}} en {{platformName}}", body: "Hola, {{name}}:\n\n{{inviter}} le ha invitado a unirse a {{organization}} en {{platformName}} para emitir y gestionar certificados.\n\n[[Aceptar invitación|{{link}}]]\n\nEsta invitación caduca en 7 días." },
    fr: { subject: "{{inviter}} vous invite à rejoindre {{organization}} sur {{platformName}}", body: "Bonjour {{name}},\n\n{{inviter}} vous invite à rejoindre {{organization}} sur {{platformName}} pour émettre et gérer des certificats.\n\n[[Accepter l'invitation|{{link}}]]\n\nCette invitation expire dans 7 jours." },
    hi: { subject: "{{inviter}} ने आपको {{platformName}} पर {{organization}} में आमंत्रित किया है", body: "नमस्ते {{name}},\n\n{{inviter}} ने आपको प्रमाणपत्र जारी करने और संभालने के लिए {{platformName}} पर {{organization}} से जुड़ने का आमंत्रण दिया है।\n\n[[आमंत्रण स्वीकार करें|{{link}}]]\n\nयह आमंत्रण 7 दिनों में समाप्त होगा।" },
    gu: { subject: "{{inviter}} એ તમને {{platformName}} પર {{organization}} માં આમંત્રણ આપ્યું છે", body: "નમસ્તે {{name}},\n\n{{inviter}} એ તમને પ્રમાણપત્રો આપવા અને સંભાળવા {{platformName}} પર {{organization}} માં જોડાવા આમંત્રણ આપ્યું છે.\n\n[[આમંત્રણ સ્વીકારો|{{link}}]]\n\nઆ આમંત્રણ 7 દિવસમાં પૂરું થશે." },
  },
  staff_added: {
    es: { subject: "{{inviter}} le añadió a {{organization}} en {{platformName}}", body: "Hola, {{name}}:\n\n{{inviter}} le dio acceso a {{organization}}. Inicie sesión y cambie de espacio de trabajo para abrirla.\n\n[[Abrir AIVEERA|{{link}}]]" },
    fr: { subject: "{{inviter}} vous a ajouté à {{organization}} sur {{platformName}}", body: "Bonjour {{name}},\n\n{{inviter}} vous a donné accès à {{organization}}. Connectez-vous et changez d'espace de travail pour l'ouvrir.\n\n[[Ouvrir AIVEERA|{{link}}]]" },
    hi: { subject: "{{inviter}} ने आपको {{platformName}} पर {{organization}} में जोड़ा है", body: "नमस्ते {{name}},\n\n{{inviter}} ने आपको {{organization}} की पहुँच दी है। इसे खोलने के लिए साइन इन करके कार्यक्षेत्र बदलें।\n\n[[AIVEERA खोलें|{{link}}]]" },
    gu: { subject: "{{inviter}} એ તમને {{platformName}} પર {{organization}} માં ઉમેર્યા છે", body: "નમસ્તે {{name}},\n\n{{inviter}} એ તમને {{organization}} ની ઍક્સેસ આપી છે. તેને ખોલવા સાઇન ઇન કરી વર્કસ્પેસ બદલો.\n\n[[AIVEERA ખોલો|{{link}}]]" },
  },
  ai_credits_low: {
    es: { subject: "{{organization}} ha usado el {{percent}} % de los créditos de IA del mes", body: "Hola, {{name}}:\n\n{{organization}} ha usado {{used}} de {{limit}} créditos de IA este mes ({{percent}} %). Cuando se agoten, la IA se detendrá hasta el {{resetDate}}.\n\nPuede comprar una recarga o mejorar su plan en cualquier momento.\n\n[[Gestionar créditos de IA|{{link}}]]" },
    fr: { subject: "{{organization}} a utilisé {{percent}} % des crédits IA du mois", body: "Bonjour {{name}},\n\n{{organization}} a utilisé {{used}} crédits IA sur {{limit}} ce mois-ci ({{percent}} %). Une fois épuisés, les fonctions IA s'arrêtent jusqu'au {{resetDate}}.\n\nVous pouvez acheter une recharge ou changer d'offre à tout moment.\n\n[[Gérer les crédits IA|{{link}}]]" },
    hi: { subject: "{{organization}} ने इस महीने के {{percent}}% AI क्रेडिट उपयोग कर लिए हैं", body: "नमस्ते {{name}},\n\n{{organization}} ने इस महीने {{limit}} में से {{used}} AI क्रेडिट उपयोग किए हैं ({{percent}}%)। समाप्त होने पर AI सुविधाएँ {{resetDate}} तक रुकेंगी।\n\nआप कभी भी टॉप-अप खरीद सकते हैं या प्लान अपग्रेड कर सकते हैं।\n\n[[AI क्रेडिट प्रबंधित करें|{{link}}]]" },
    gu: { subject: "{{organization}} એ આ મહિનાની {{percent}}% AI ક્રેડિટ વાપરી છે", body: "નમસ્તે {{name}},\n\n{{organization}} એ આ મહિને {{limit}} માંથી {{used}} AI ક્રેડિટ વાપરી છે ({{percent}}%). પૂરી થાય ત્યારે AI સુવિધાઓ {{resetDate}} સુધી અટકશે.\n\nતમે ગમે ત્યારે ટોપ-અપ ખરીદી શકો અથવા પ્લાન અપગ્રેડ કરી શકો.\n\n[[AI ક્રેડિટ સંભાળો|{{link}}]]" },
  },
  plan_renewal_due: {
    es: { subject: "Su plan {{plan}} termina el {{endDate}}", body: "Hola, {{name}}:\n\nEl plan {{plan}} de {{organization}} está pagado hasta el {{endDate}} y no se renueva solo. Después de esa fecha, sus funciones siguen activas hasta el {{graceDate}}; luego la organización pasa al plan gratuito.\n\nRenuévelo para mantener sus funciones sin interrupción.\n\n[[Renovar plan|{{link}}]]" },
    fr: { subject: "Votre offre {{plan}} se termine le {{endDate}}", body: "Bonjour {{name}},\n\nL'offre {{plan}} de {{organization}} est payée jusqu'au {{endDate}} et ne se renouvelle pas automatiquement. Après cette date, vos fonctionnalités restent actives jusqu'au {{graceDate}} ; l'organisation passe ensuite à l'offre gratuite.\n\nRenouvelez-la pour garder vos fonctionnalités sans interruption.\n\n[[Renouveler l'offre|{{link}}]]" },
    hi: { subject: "आपका {{plan}} प्लान {{endDate}} को समाप्त होगा", body: "नमस्ते {{name}},\n\n{{organization}} का {{plan}} प्लान {{endDate}} तक भुगतान किया गया है और अपने आप नवीनीकृत नहीं होता। उस तारीख के बाद आपकी सुविधाएँ {{graceDate}} तक चालू रहेंगी; फिर संगठन मुफ़्त प्लान पर चला जाएगा।\n\nबिना रुकावट सुविधाएँ बनाए रखने के लिए इसे नवीनीकृत करें।\n\n[[प्लान नवीनीकृत करें|{{link}}]]" },
    gu: { subject: "તમારો {{plan}} પ્લાન {{endDate}} એ પૂરો થશે", body: "નમસ્તે {{name}},\n\n{{organization}} નો {{plan}} પ્લાન {{endDate}} સુધી ચૂકવેલો છે અને આપમેળે રિન્યૂ થતો નથી. એ તારીખ પછી તમારી સુવિધાઓ {{graceDate}} સુધી ચાલુ રહેશે; પછી સંસ્થા મફત પ્લાન પર જશે.\n\nવિક્ષેપ વિના સુવિધાઓ ચાલુ રાખવા તેને રિન્યૂ કરો.\n\n[[પ્લાન રિન્યૂ કરો|{{link}}]]" },
  },
  payment_receipt: {
    es: { subject: "Recibo {{invoiceNumber}} de {{platformName}}", body: "Hola, {{name}}:\n\nGracias por su pago de {{amount}} por {{description}}.\n\nFactura: {{invoiceNumber}}\nFecha: {{date}}\n\n[[Descargar factura|{{link}}]]" },
    fr: { subject: "Reçu {{invoiceNumber}} de {{platformName}}", body: "Bonjour {{name}},\n\nMerci pour votre paiement de {{amount}} pour {{description}}.\n\nFacture : {{invoiceNumber}}\nDate : {{date}}\n\n[[Télécharger la facture|{{link}}]]" },
    hi: { subject: "{{platformName}} से रसीद {{invoiceNumber}}", body: "नमस्ते {{name}},\n\n{{description}} के लिए {{amount}} के भुगतान के लिए धन्यवाद।\n\nइनवॉइस: {{invoiceNumber}}\nतारीख: {{date}}\n\n[[इनवॉइस डाउनलोड करें|{{link}}]]" },
    gu: { subject: "{{platformName}} તરફથી રસીદ {{invoiceNumber}}", body: "નમસ્તે {{name}},\n\n{{description}} માટે {{amount}} ની ચુકવણી બદલ આભાર.\n\nઇન્વૉઇસ: {{invoiceNumber}}\nતારીખ: {{date}}\n\n[[ઇન્વૉઇસ ડાઉનલોડ કરો|{{link}}]]" },
  },
  recipient_magic_link: {
    es: { subject: "Su enlace de acceso a {{platformName}}", body: "Hola:\n\nUse el botón para iniciar sesión y ver todos los certificados emitidos a {{email}}.\n\n[[Iniciar sesión|{{link}}]]\n\nEste enlace funciona una sola vez y caduca en {{minutes}} minutos. Si no lo solicitó, ignore este mensaje." },
    fr: { subject: "Votre lien de connexion à {{platformName}}", body: "Bonjour,\n\nUtilisez le bouton ci-dessous pour vous connecter et voir tous les certificats délivrés à {{email}}.\n\n[[Se connecter|{{link}}]]\n\nCe lien ne fonctionne qu'une fois et expire dans {{minutes}} minutes. Si vous ne l'avez pas demandé, ignorez ce message." },
    hi: { subject: "आपका {{platformName}} साइन-इन लिंक", body: "नमस्ते,\n\n{{email}} को जारी किए गए सभी प्रमाणपत्र देखने के लिए नीचे के बटन से साइन इन करें।\n\n[[साइन इन करें|{{link}}]]\n\nयह लिंक केवल एक बार काम करता है और {{minutes}} मिनट में समाप्त हो जाता है। यदि आपने इसका अनुरोध नहीं किया, तो इस ईमेल को अनदेखा करें।" },
    gu: { subject: "તમારી {{platformName}} સાઇન-ઇન લિંક", body: "નમસ્તે,\n\n{{email}} ને આપેલાં બધાં પ્રમાણપત્રો જોવા નીચેના બટનથી સાઇન ઇન કરો.\n\n[[સાઇન ઇન કરો|{{link}}]]\n\nઆ લિંક ફક્ત એક જ વાર કામ કરે છે અને {{minutes}} મિનિટમાં પૂરી થાય છે. જો તમે તે માંગી ન હોય, તો આ ઇમેઇલ અવગણો." },
  },
  recipient_email_claim: {
    es: { subject: "Confirme {{email}} para sus certificados de {{platformName}}", body: "Hola:\n\nLa cuenta de {{platformName}} {{accountEmail}} pidió añadir {{email}}, para que los certificados emitidos a esta dirección aparezcan en esa cuenta. Si esta dirección ya tiene su propia cuenta, las dos pueden fusionarse.\n\n[[Revisar solicitud|{{link}}]]\n\nSolo {{accountEmail}} puede confirmarlo, con la sesión iniciada. Este enlace funciona una sola vez y caduca en {{minutes}} minutos. Si no lo solicitó, ignore este mensaje: no cambia nada." },
    fr: { subject: "Confirmez {{email}} pour vos certificats {{platformName}}", body: "Bonjour,\n\nLe compte {{platformName}} {{accountEmail}} a demandé d'ajouter {{email}}, afin que les certificats délivrés à cette adresse apparaissent dans ce compte. Si cette adresse a déjà son propre compte, les deux peuvent être fusionnés.\n\n[[Examiner la demande|{{link}}]]\n\nSeul {{accountEmail}} peut confirmer, une fois connecté. Ce lien ne fonctionne qu'une fois et expire dans {{minutes}} minutes. Si vous ne l'avez pas demandé, ignorez ce message : rien ne change." },
    hi: { subject: "अपने {{platformName}} प्रमाणपत्रों के लिए {{email}} की पुष्टि करें", body: "नमस्ते,\n\n{{platformName}} खाते {{accountEmail}} ने {{email}} जोड़ने का अनुरोध किया है, ताकि इस पते पर जारी प्रमाणपत्र उस खाते में दिखें। यदि इस पते का पहले से अपना खाता है, तो दोनों को मिलाया जा सकता है।\n\n[[अनुरोध देखें|{{link}}]]\n\nकेवल {{accountEmail}} ही साइन इन रहकर इसकी पुष्टि कर सकता है। यह लिंक केवल एक बार काम करता है और {{minutes}} मिनट में समाप्त हो जाता है। यदि आपने इसका अनुरोध नहीं किया, तो इस ईमेल को अनदेखा करें: कुछ नहीं बदलेगा।" },
    gu: { subject: "તમારાં {{platformName}} પ્રમાણપત્રો માટે {{email}} ની ખાતરી કરો", body: "નમસ્તે,\n\n{{platformName}} ખાતા {{accountEmail}} એ {{email}} ઉમેરવા વિનંતી કરી છે, જેથી આ સરનામે આપેલાં પ્રમાણપત્રો એ ખાતામાં દેખાય. જો આ સરનામાનું પહેલેથી પોતાનું ખાતું હોય, તો બંને જોડી શકાય છે.\n\n[[વિનંતી જુઓ|{{link}}]]\n\nફક્ત {{accountEmail}} જ સાઇન ઇન રહીને તેની ખાતરી કરી શકે છે. આ લિંક ફક્ત એક જ વાર કામ કરે છે અને {{minutes}} મિનિટમાં પૂરી થાય છે. જો તમે તે માંગી ન હોય, તો આ ઇમેઇલ અવગણો: કંઈ બદલાશે નહીં." },
  },
  signing_certificate_expiring: {
    es: { subject: "El certificado de firma de PDF de {{organization}} caduca el {{expiresAt}}", body: "Hola, {{name}}:\n\nEl certificado que firma los PDF de certificados de {{organization}} ({{subject}}) caduca el {{expiresAt}}, dentro de {{days}} días.\n\nLos PDF firmados antes siguen siendo válidos. Después de esa fecha, los nuevos PDF se firman con el certificado de {{platformName}} hasta que suba uno renovado.\n\n[[Subir un certificado nuevo|{{link}}]]" },
    fr: { subject: "Le certificat de signature PDF de {{organization}} expire le {{expiresAt}}", body: "Bonjour {{name}},\n\nLe certificat qui signe les PDF de certificats de {{organization}} ({{subject}}) expire le {{expiresAt}}, dans {{days}} jours.\n\nLes PDF signés avant cette date restent valides. Ensuite, les nouveaux PDF sont signés avec le certificat de {{platformName}} jusqu'à ce que vous en téléversiez un nouveau.\n\n[[Téléverser un nouveau certificat|{{link}}]]" },
    hi: { subject: "{{organization}} का PDF हस्ताक्षर प्रमाणपत्र {{expiresAt}} को समाप्त होगा", body: "नमस्ते {{name}},\n\n{{organization}} के प्रमाणपत्र PDF पर हस्ताक्षर करने वाला प्रमाणपत्र ({{subject}}) {{expiresAt}} को, {{days}} दिनों में, समाप्त होगा।\n\nउससे पहले हस्ताक्षरित PDF मान्य रहेंगे। उस तारीख के बाद, जब तक आप नवीनीकृत प्रमाणपत्र अपलोड नहीं करते, नए PDF {{platformName}} के प्रमाणपत्र से हस्ताक्षरित होंगे।\n\n[[नया प्रमाणपत्र अपलोड करें|{{link}}]]" },
    gu: { subject: "{{organization}} નું PDF સહી પ્રમાણપત્ર {{expiresAt}} એ પૂરું થશે", body: "નમસ્તે {{name}},\n\n{{organization}} ના પ્રમાણપત્ર PDF પર સહી કરતું પ્રમાણપત્ર ({{subject}}) {{expiresAt}} એ, {{days}} દિવસમાં, પૂરું થશે.\n\nએ પહેલાં સહી થયેલા PDF માન્ય રહેશે. એ તારીખ પછી, તમે રિન્યૂ કરેલું પ્રમાણપત્ર અપલોડ ન કરો ત્યાં સુધી નવા PDF {{platformName}} ના પ્રમાણપત્રથી સહી થશે.\n\n[[નવું પ્રમાણપત્ર અપલોડ કરો|{{link}}]]" },
  },
  approval_requested: {
    es: { subject: "Aprobación necesaria: {{count}} certificado(s) de {{organization}}", body: "Hola, {{name}}:\n\n{{requester}} pidió emitir {{count}} certificado(s) de {{organization}}: {{item}}.\n\nNo se emite ni se envía nada a los destinatarios hasta que alguien lo apruebe.\n\n[[Revisar aprobaciones|{{link}}]]" },
    fr: { subject: "Approbation requise : {{count}} certificat(s) pour {{organization}}", body: "Bonjour {{name}},\n\n{{requester}} a demandé à délivrer {{count}} certificat(s) pour {{organization}} : {{item}}.\n\nRien n'est délivré ni envoyé aux destinataires tant que quelqu'un ne l'a pas approuvé.\n\n[[Examiner les approbations|{{link}}]]" },
    hi: { subject: "अनुमोदन आवश्यक: {{organization}} के {{count}} प्रमाणपत्र", body: "नमस्ते {{name}},\n\n{{requester}} ने {{organization}} के लिए {{count}} प्रमाणपत्र जारी करने का अनुरोध किया है: {{item}}।\n\nजब तक कोई इसे अनुमोदित नहीं करता, कुछ भी जारी नहीं होगा और प्राप्तकर्ताओं को ईमेल नहीं भेजा जाएगा।\n\n[[अनुमोदन देखें|{{link}}]]" },
    gu: { subject: "મંજૂરી જરૂરી: {{organization}} નાં {{count}} પ્રમાણપત્ર", body: "નમસ્તે {{name}},\n\n{{requester}} એ {{organization}} માટે {{count}} પ્રમાણપત્ર આપવા વિનંતી કરી છે: {{item}}.\n\nકોઈ મંજૂર ન કરે ત્યાં સુધી કંઈ આપવામાં કે પ્રાપ્તકર્તાઓને ઇમેઇલ કરવામાં આવશે નહીં.\n\n[[મંજૂરીઓ જુઓ|{{link}}]]" },
  },
  approval_approved: {
    es: { subject: "Aprobado: {{item}}", body: "Hola, {{name}}:\n\n{{approver}} aprobó {{count}} certificado(s) de {{organization}}: {{item}}. Ya están emitidos.\n\nComentario: {{comment}}\n\n[[Abrir|{{link}}]]" },
    fr: { subject: "Approuvé : {{item}}", body: "Bonjour {{name}},\n\n{{approver}} a approuvé {{count}} certificat(s) pour {{organization}} : {{item}}. Ils sont maintenant délivrés.\n\nCommentaire : {{comment}}\n\n[[Ouvrir|{{link}}]]" },
    hi: { subject: "अनुमोदित: {{item}}", body: "नमस्ते {{name}},\n\n{{approver}} ने {{organization}} के {{count}} प्रमाणपत्र अनुमोदित किए: {{item}}। अब वे जारी हो गए हैं।\n\nटिप्पणी: {{comment}}\n\n[[खोलें|{{link}}]]" },
    gu: { subject: "મંજૂર: {{item}}", body: "નમસ્તે {{name}},\n\n{{approver}} એ {{organization}} નાં {{count}} પ્રમાણપત્ર મંજૂર કર્યાં: {{item}}. હવે તે આપવામાં આવ્યાં છે.\n\nટિપ્પણી: {{comment}}\n\n[[ખોલો|{{link}}]]" },
  },
  approval_rejected: {
    es: { subject: "No aprobado: {{item}}", body: "Hola, {{name}}:\n\n{{approver}} rechazó {{count}} certificado(s) de {{organization}}: {{item}}. Volvieron a borrador, así que puede cambiarlos y volver a pedirlo.\n\nComentario: {{comment}}\n\n[[Abrir|{{link}}]]" },
    fr: { subject: "Non approuvé : {{item}}", body: "Bonjour {{name}},\n\n{{approver}} a refusé {{count}} certificat(s) pour {{organization}} : {{item}}. Ils sont revenus en brouillon : vous pouvez les modifier et redemander.\n\nCommentaire : {{comment}}\n\n[[Ouvrir|{{link}}]]" },
    hi: { subject: "अनुमोदित नहीं: {{item}}", body: "नमस्ते {{name}},\n\n{{approver}} ने {{organization}} के {{count}} प्रमाणपत्र अस्वीकार किए: {{item}}। वे फिर से ड्राफ़्ट में हैं, ताकि आप उन्हें बदलकर दोबारा अनुरोध कर सकें।\n\nटिप्पणी: {{comment}}\n\n[[खोलें|{{link}}]]" },
    gu: { subject: "મંજૂર નથી: {{item}}", body: "નમસ્તે {{name}},\n\n{{approver}} એ {{organization}} નાં {{count}} પ્રમાણપત્ર નામંજૂર કર્યાં: {{item}}. તે ફરી ડ્રાફ્ટમાં છે, જેથી તમે તેને બદલીને ફરી વિનંતી કરી શકો.\n\nટિપ્પણી: {{comment}}\n\n[[ખોલો|{{link}}]]" },
  },
  signature_requested: {
    es: { subject: "Firme {{count}} certificado(s) de {{organization}}", body: "Hola, {{name}}:\n\n{{count}} certificado(s) de {{organization}} necesitan su firma como {{designation}}: {{item}}.\n\nSe emiten cuando todos los firmantes han firmado.\n\n[[Revisar y firmar|{{link}}]]" },
    fr: { subject: "Veuillez signer {{count}} certificat(s) pour {{organization}}", body: "Bonjour {{name}},\n\n{{count}} certificat(s) pour {{organization}} attendent votre signature en tant que {{designation}} : {{item}}.\n\nIls sont délivrés lorsque tous les signataires ont signé.\n\n[[Examiner et signer|{{link}}]]" },
    hi: { subject: "कृपया {{organization}} के {{count}} प्रमाणपत्रों पर हस्ताक्षर करें", body: "नमस्ते {{name}},\n\n{{organization}} के {{count}} प्रमाणपत्रों पर {{designation}} के रूप में आपके हस्ताक्षर चाहिए: {{item}}।\n\nसभी हस्ताक्षरकर्ताओं के हस्ताक्षर के बाद वे जारी होंगे।\n\n[[देखें और हस्ताक्षर करें|{{link}}]]" },
    gu: { subject: "કૃપા કરીને {{organization}} નાં {{count}} પ્રમાણપત્ર પર સહી કરો", body: "નમસ્તે {{name}},\n\n{{organization}} નાં {{count}} પ્રમાણપત્ર પર {{designation}} તરીકે તમારી સહી જોઈએ છે: {{item}}.\n\nબધા સહીકર્તાઓ સહી કરે પછી તે આપવામાં આવશે.\n\n[[જુઓ અને સહી કરો|{{link}}]]" },
  },
  signature_reminder: {
    es: { subject: "Recordatorio: {{count}} certificado(s) esperan su firma", body: "Hola, {{name}}:\n\n{{count}} certificado(s) de {{organization}} siguen esperando su firma como {{designation}}: {{item}}.\n\nLos destinatarios reciben sus certificados cuando todos los firmantes han firmado.\n\n[[Revisar y firmar|{{link}}]]" },
    fr: { subject: "Rappel : {{count}} certificat(s) attendent votre signature", body: "Bonjour {{name}},\n\n{{count}} certificat(s) pour {{organization}} attendent toujours votre signature en tant que {{designation}} : {{item}}.\n\nLes destinataires reçoivent leurs certificats lorsque tous les signataires ont signé.\n\n[[Examiner et signer|{{link}}]]" },
    hi: { subject: "अनुस्मारक: {{count}} प्रमाणपत्र आपके हस्ताक्षर की प्रतीक्षा में हैं", body: "नमस्ते {{name}},\n\n{{organization}} के {{count}} प्रमाणपत्र अभी भी {{designation}} के रूप में आपके हस्ताक्षर की प्रतीक्षा में हैं: {{item}}।\n\nसभी हस्ताक्षरकर्ताओं के हस्ताक्षर के बाद प्राप्तकर्ताओं को उनके प्रमाणपत्र मिलेंगे।\n\n[[देखें और हस्ताक्षर करें|{{link}}]]" },
    gu: { subject: "યાદ અપાવીએ: {{count}} પ્રમાણપત્ર તમારી સહીની રાહ જુએ છે", body: "નમસ્તે {{name}},\n\n{{organization}} નાં {{count}} પ્રમાણપત્ર હજુ પણ {{designation}} તરીકે તમારી સહીની રાહ જુએ છે: {{item}}.\n\nબધા સહીકર્તાઓ સહી કરે પછી પ્રાપ્તકર્તાઓને તેમનાં પ્રમાણપત્ર મળશે.\n\n[[જુઓ અને સહી કરો|{{link}}]]" },
  },
};

export const EMAIL_FOOTER: Record<Locale, string> = {
  en: "Sent by {{platformName}} · Certificate Verification System",
  es: "Enviado por {{platformName}} · Sistema de verificación de certificados",
  fr: "Envoyé par {{platformName}} · Système de vérification de certificats",
  hi: "{{platformName}} द्वारा भेजा गया · प्रमाणपत्र सत्यापन प्रणाली",
  gu: "{{platformName}} દ્વારા મોકલાયેલ · પ્રમાણપત્ર ચકાસણી સિસ્ટમ",
};

/** The translated text, or null when the template was edited (the administrator's own wording wins) or isn't translated. */
export function localizedEmail(tpl: EmailTemplate, locale: Locale | null | undefined): Text | null {
  if (!locale || locale === "en") return null;
  const original = MIGRATION_TEMPLATES[tpl.key] ?? DEFAULT_EMAIL_TEMPLATES.find((t) => t.key === tpl.key);
  const same = (a: string, b: string) => a.replace(/\r\n/g, "\n").trim() === b.trim();
  if (!original || !same(tpl.subject, original.subject) || !same(tpl.body, original.body) || tpl.subjectB?.trim() || tpl.bodyB?.trim()) return null;
  return EMAIL_TEXTS[tpl.key]?.[locale] ?? null;
}
