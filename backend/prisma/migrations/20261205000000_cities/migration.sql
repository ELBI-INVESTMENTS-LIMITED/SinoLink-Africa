-- Cities people can pick on their profile, per country. Administrators maintain them in Master data.
CREATE TABLE "City" (
    "id" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "City_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "City_countryCode_name_key" ON "City"("countryCode", "name");
CREATE INDEX "City_countryCode_idx" ON "City"("countryCode");

-- Major cities and trade hubs. sortOrder keeps the bigger cities first; the rest of the list is alphabetical in the app.
INSERT INTO "City" ("id", "countryCode", "name", "sortOrder")
SELECT gen_random_uuid()::text, v.c, v.n, v.o FROM (VALUES
  ('UG','Kampala',1),('UG','Entebbe',2),('UG','Jinja',3),('UG','Mbarara',4),('UG','Gulu',5),('UG','Mbale',6),('UG','Fort Portal',7),('UG','Masaka',8),('UG','Lira',9),('UG','Arua',10),
  ('KE','Nairobi',1),('KE','Mombasa',2),('KE','Kisumu',3),('KE','Nakuru',4),('KE','Eldoret',5),('KE','Thika',6),('KE','Malindi',7),('KE','Kitale',8),('KE','Garissa',9),('KE','Nyeri',10),
  ('TZ','Dar es Salaam',1),('TZ','Dodoma',2),('TZ','Arusha',3),('TZ','Mwanza',4),('TZ','Zanzibar',5),('TZ','Mbeya',6),('TZ','Morogoro',7),('TZ','Tanga',8),('TZ','Moshi',9),('TZ','Kigoma',10),
  ('RW','Kigali',1),('RW','Huye',2),('RW','Musanze',3),('RW','Rubavu',4),('RW','Muhanga',5),('RW','Rusizi',6),('RW','Nyagatare',7),
  ('BI','Bujumbura',1),('BI','Gitega',2),('BI','Ngozi',3),('BI','Rumonge',4),
  ('SS','Juba',1),('SS','Wau',2),('SS','Malakal',3),('SS','Yei',4),
  ('ET','Addis Ababa',1),('ET','Dire Dawa',2),('ET','Mekelle',3),('ET','Gondar',4),('ET','Hawassa',5),('ET','Bahir Dar',6),('ET','Adama',7),('ET','Jimma',8),
  ('SO','Mogadishu',1),('SO','Hargeisa',2),('SO','Bosaso',3),('SO','Kismayo',4),
  ('DJ','Djibouti',1),
  ('CD','Kinshasa',1),('CD','Lubumbashi',2),('CD','Goma',3),('CD','Kisangani',4),('CD','Bukavu',5),('CD','Mbuji-Mayi',6),
  ('CG','Brazzaville',1),('CG','Pointe-Noire',2),
  ('ZM','Lusaka',1),('ZM','Ndola',2),('ZM','Kitwe',3),('ZM','Livingstone',4),('ZM','Kabwe',5),
  ('ZW','Harare',1),('ZW','Bulawayo',2),('ZW','Mutare',3),('ZW','Gweru',4),
  ('MW','Lilongwe',1),('MW','Blantyre',2),('MW','Mzuzu',3),('MW','Zomba',4),
  ('MZ','Maputo',1),('MZ','Beira',2),('MZ','Nampula',3),('MZ','Matola',4),
  ('AO','Luanda',1),('AO','Huambo',2),('AO','Lobito',3),('AO','Benguela',4),
  ('NA','Windhoek',1),('BW','Gaborone',1),('MG','Antananarivo',1),('MU','Port Louis',1),
  ('ZA','Johannesburg',1),('ZA','Cape Town',2),('ZA','Durban',3),('ZA','Pretoria',4),('ZA','Gqeberha',5),('ZA','Bloemfontein',6),
  ('NG','Lagos',1),('NG','Abuja',2),('NG','Kano',3),('NG','Ibadan',4),('NG','Port Harcourt',5),('NG','Kaduna',6),('NG','Benin City',7),('NG','Enugu',8),
  ('GH','Accra',1),('GH','Kumasi',2),('GH','Tamale',3),('GH','Takoradi',4),('GH','Cape Coast',5),
  ('CI','Abidjan',1),('CI','Yamoussoukro',2),('CI','Bouaké',3),
  ('SN','Dakar',1),('SN','Thiès',2),('SN','Saint-Louis',3),
  ('CM','Douala',1),('CM','Yaoundé',2),
  ('GA','Libreville',1),('ML','Bamako',1),('BF','Ouagadougou',1),('TG','Lomé',1),('BJ','Cotonou',1),('BJ','Porto-Novo',2),
  ('NE','Niamey',1),('SL','Freetown',1),('LR','Monrovia',1),('GM','Banjul',1),('GN','Conakry',1),
  ('EG','Cairo',1),('EG','Alexandria',2),('EG','Giza',3),('EG','Port Said',4),('EG','Suez',5),
  ('MA','Casablanca',1),('MA','Rabat',2),('MA','Marrakesh',3),('MA','Tangier',4),('MA','Fes',5),
  ('DZ','Algiers',1),('DZ','Oran',2),('TN','Tunis',1),('TN','Sfax',2),('LY','Tripoli',1),('LY','Benghazi',2),
  ('SD','Khartoum',1),('SD','Omdurman',2),
  ('CN','Guangzhou',1),('CN','Shenzhen',2),('CN','Yiwu',3),('CN','Shanghai',4),('CN','Beijing',5),('CN','Hangzhou',6),('CN','Ningbo',7),('CN','Foshan',8),('CN','Dongguan',9),('CN','Xiamen',10),('CN','Qingdao',11),('CN','Tianjin',12),('CN','Shantou',13),('CN','Zhongshan',14),
  ('HK','Hong Kong',1)
) AS v(c, n, o)
ON CONFLICT ("countryCode", "name") DO NOTHING;
