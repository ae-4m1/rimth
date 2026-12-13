'use strict';
/**
 * Infrastructure projects the brain can decide to build in the city
 * All tied to afforestation and cooling, feasible at the Rimth pilot sites, with estimated costs (AED); not real quotes.
 * Before building, the brain tries every project inside the digital twin (with/without it) and computes the annual return and payback period.
 */
const PROJECTS = [
  { id: 'mulch', ar: 'تغطية التربة بالمهاد (حصى وقش نخيل معاد تدويره)', cost: 120000, upkeep: 15000, kind: 'sim',
    why: 'يقلل تبخر الماء من سطح التربة حول الجذور', mods: { loss: 0.991 } },
  { id: 'subdrip', ar: 'تحويل الري إلى تنقيط تحت سطحي', cost: 380000, upkeep: 20000, kind: 'sim',
    why: 'يوصل الماء مباشرة لمنطقة الجذور فيرفع كفاءة الري', mods: { eff: 0.07 } },
  { id: 'sensors', ar: 'شبكة حساسات رطوبة التربة اللاسلكية', cost: 160000, upkeep: 18000, kind: 'sim',
    why: 'يمنع الري الزائد الذي يتسرب للعمق دون فائدة', mods: { loss: 0.988, eff: 0.03 } },
  { id: 'checkdams', ar: 'سدود تغذية صغيرة (حجرية) في الأودية', cost: 420000, upkeep: 10000, kind: 'sim',
    why: 'تحجز السيول فتغذي المياه الجوفية وتروي أشجار الأودية', mods: { wadiH: 1.6, gwWadi: 0.12 } },
  { id: 'raintanks', ar: 'تجميع مياه الأمطار من الأسطح والشوارع إلى أحواض الأشجار', cost: 260000, upkeep: 12000, kind: 'sim',
    why: 'يضيف مياه أمطار مجانية لأشجار الأحياء والأرصفة', mods: { urbanH: 3 } },
  { id: 'solar', ar: 'مضخات ري تعمل بالطاقة الشمسية', cost: 520000, upkeep: 15000, kind: 'money',
    why: 'تخفض كلفة ضخ المتر المكعب من 3.0 إلى 2.2 درهم', mods: { waterPrice: 2.2 } },
  { id: 'nursery', ar: 'مشتل محلي لإكثار الغاف والسمر والسدر من بذور المنطقة', cost: 350000, upkeep: 45000, kind: 'money',
    why: 'يخفض سعر الشتلة 35% وشتلاته متأقلمة مع المناخ المحلي', mods: { saplingDisc: 0.35 } },
  { id: 'accesstrack', ar: 'مسارات خدمة جبلية مع خط ري رئيسي للمنحدرات', cost: 650000, upkeep: 25000, kind: 'sim',
    why: 'يمدّ شبكة الري 200م إضافية داخل المناطق الصخرية ويسمح بالمنحدرات حتى 30° بدل الصهاريج', mods: { reach: 200 } },
  { id: 'rafisahline', ar: 'خط ري من بحيرة سد الرفيصة بالجاذبية', cost: 700000, upkeep: 20000, kind: 'cap',
    why: 'يستفيد من مياه السد المحتجزة لري الأحياء الغربية ويرفع سعة الري 120 م³/يوم', mods: { waterCap: 120 } },
  { id: 'tseline', ar: 'تمديد خط مياه معالجة (TSE) إضافي من محطة المعالجة', cost: 900000, upkeep: 30000, kind: 'cap',
    why: 'يرفع سعة الري اليومية 150 م³ حين يصبح الماء هو العائق أمام التوسع', mods: { waterCap: 150 } },
];
const BASE_MODS = { eff: 0, loss: 0.985, wadiH: 1, urbanH: 0, gwWadi: 0, saplingDisc: 0, reach: 0 };

// Safe limits for every effect (any proposal outside them is clipped)
const EFFECTS = {
  loss: [0.986, 0.993, 'تقليل فقد الرطوبة من التربة'], eff: [0, 0.08, 'رفع كفاءة الري'], wadiH: [1, 1.8, 'مضاعفة حصاد السيول في الأودية'],
  urbanH: [0, 4, 'مياه أمطار إضافية للأحياء والأرصفة'], gwWadi: [0, 0.15, 'تغذية المياه الجوفية في الأودية'], saplingDisc: [0, 0.4, 'خصم على سعر الشتلة'],
  waterPrice: [1.5, 3.0, 'سعر المتر المكعب الجديد'], waterCap: [0, 300, 'سعة ري إضافية م³/يوم'], reach: [0, 300, 'مدّ شبكة الري داخل المناطق الوعرة (متر)'],
};
// Merges the effects of built projects (a list of mods objects)
function combineMods(list) {
  const m = Object.assign({}, BASE_MODS);
  for (const o of list) {
    if (!o) continue;
    if (o.loss) m.loss = Math.max(m.loss, o.loss) + (m.loss > 0.985 && o.loss > 0.985 ? 0.001 : 0);
    if (o.eff) m.eff += o.eff;
    if (o.wadiH) m.wadiH *= o.wadiH;
    if (o.gwWadi) m.gwWadi += o.gwWadi;
    if (o.urbanH) m.urbanH += o.urbanH;
    if (o.reach) m.reach = (m.reach || 0) + o.reach;
    if (o.saplingDisc) m.saplingDisc = Math.max(m.saplingDisc, o.saplingDisc);
  }
  m.loss = Math.min(0.993, m.loss); m.eff = Math.min(0.1, m.eff); m.wadiH = Math.min(2.5, m.wadiH); m.gwWadi = Math.min(0.25, m.gwWadi); m.urbanH = Math.min(6, m.urbanH);
  return m;
}
const kindOf = mods => mods.waterCap ? 'cap' : (mods.waterPrice || mods.saplingDisc) ? 'money' : 'sim';

// Benefit-to-AED conversion values (assumptions declared in the UI)
const VALUE = { shadeM2Year: 25, deadTree: 220 };

module.exports = { PROJECTS, BASE_MODS, combineMods, kindOf, EFFECTS, VALUE };
