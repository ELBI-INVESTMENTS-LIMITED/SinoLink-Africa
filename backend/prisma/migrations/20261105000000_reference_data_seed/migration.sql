-- Reference data the apps' dropdowns depend on. Nothing seeded these tables before, so a fresh deployment had an empty
-- country list. Every insert is skipped when the row (or, for categories, any category) already exists, so values an
-- administrator has since edited are never overwritten.
INSERT INTO "Country" ("code", "name", "dialCode") VALUES
  ('CN','China','+86'),('HK','Hong Kong','+852'),
  ('UG','Uganda','+256'),('KE','Kenya','+254'),('TZ','Tanzania','+255'),('RW','Rwanda','+250'),('BI','Burundi','+257'),
  ('SS','South Sudan','+211'),('ET','Ethiopia','+251'),('SO','Somalia','+252'),('DJ','Djibouti','+253'),
  ('CD','DR Congo','+243'),('CG','Congo','+242'),('ZM','Zambia','+260'),('ZW','Zimbabwe','+263'),('MW','Malawi','+265'),
  ('MZ','Mozambique','+258'),('AO','Angola','+244'),('NA','Namibia','+264'),('BW','Botswana','+267'),('ZA','South Africa','+27'),
  ('MG','Madagascar','+261'),('MU','Mauritius','+230'),
  ('NG','Nigeria','+234'),('GH','Ghana','+233'),('CI','Côte d''Ivoire','+225'),('SN','Senegal','+221'),('CM','Cameroon','+237'),
  ('GA','Gabon','+241'),('ML','Mali','+223'),('BF','Burkina Faso','+226'),('TG','Togo','+228'),('BJ','Benin','+229'),
  ('NE','Niger','+227'),('SL','Sierra Leone','+232'),('LR','Liberia','+231'),('GM','Gambia','+220'),('GN','Guinea','+224'),
  ('EG','Egypt','+20'),('MA','Morocco','+212'),('DZ','Algeria','+213'),('TN','Tunisia','+216'),('LY','Libya','+218'),('SD','Sudan','+249')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "Currency" ("code", "name", "minorUnit") VALUES
  ('USD','US Dollar',2),('CNY','Chinese Yuan',2),
  ('UGX','Ugandan Shilling',0),('KES','Kenyan Shilling',2),('TZS','Tanzanian Shilling',2),('RWF','Rwandan Franc',0),
  ('ETB','Ethiopian Birr',2),('ZMW','Zambian Kwacha',2),('ZAR','South African Rand',2),('NGN','Nigerian Naira',2),
  ('GHS','Ghanaian Cedi',2),('EGP','Egyptian Pound',2),('MAD','Moroccan Dirham',2),('XOF','West African CFA Franc',0),('XAF','Central African CFA Franc',0)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "Category" ("id", "nameEn", "nameZh", "sortOrder")
SELECT gen_random_uuid()::text, v.en, v.zh, v.ord FROM (VALUES
  ('Electronics','电子产品',1),('Machinery & equipment','机械设备',2),('Vehicles & spare parts','车辆及配件',3),
  ('Building materials','建筑材料',4),('Clothing & textiles','服装纺织',5),('Home & furniture','家居家具',6),
  ('Solar & energy','太阳能与能源',7),('Agriculture & food equipment','农业与食品设备',8),('Beauty & personal care','美妆个护',9),
  ('Packaging & printing','包装印刷',10),('Medical supplies','医疗用品',11),('Other','其他',99)
) AS v(en, zh, ord)
WHERE NOT EXISTS (SELECT 1 FROM "Category");
