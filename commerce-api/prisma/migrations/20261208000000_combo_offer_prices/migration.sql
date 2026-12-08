-- Aavaruchi Combo pricing.xlsx, Combo!B3:F20. Both chicken offers have distinct IDs.
-- Create deals only when both uniquely identified 1 kg component packs exist.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET SESSION group_concat_max_len = 65536;
CREATE TEMPORARY TABLE `workbook_combos` (
  `position` INT PRIMARY KEY,
  `slug` VARCHAR(80) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `price` DECIMAL(12,2) NOT NULL,
  `image` VARCHAR(80) NOT NULL,
  `firstSlug` VARCHAR(80) NOT NULL,
  `secondSlug` VARCHAR(80) NOT NULL
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO `workbook_combos` VALUES
  (1, 'mango-tomato', 'Mango & Tomato Pickle Combo', 1600.00, 'mango-tomato', 'classic-mango-pickle', 'tomato-pickle'),
  (2, 'gongura-bellam', 'Gongura & Bellam Avakaya Combo', 1600.00, 'gongura-bellam', 'gongura-pickle', 'bellam-avakaya'),
  (3, 'kandi-munagaku', 'Kandi & Munagaku Karam Combo', 1300.00, 'kandi-munagaku', 'kandi-karam-podi', 'munagaku-karam-podi'),
  (4, 'palli-kura', 'Palli Karam & Kura Podi Combo', 1300.00, 'palli-kura', 'palli-karam-podi', 'kura-podi'),
  (5, 'chicken', 'Chicken Combo', 2700.00, 'chicken-gongura', 'chicken-boneless-pickle', 'gongura-chicken-pickle'),
  (6, 'chicken-mutton', 'Chicken & Mutton Pickle Combo', 3900.00, 'chicken-mutton', 'chicken-boneless-pickle', 'mutton-boneless-pickle'),
  (7, 'fish-prawns', 'Apollo Fish & Prawns Pickle Combo', 3400.00, 'fish-prawns', 'apollo-fish-boneless-pickle', 'fresh-prawns-pickle'),
  (8, 'non-veg-chicken', 'Non-Veg Chicken Combo', 2900.00, 'chicken-gongura', 'chicken-boneless-pickle', 'gongura-chicken-pickle'),
  (9, 'prawns-gongura', 'Fresh & Gongura Prawns Combo', 3900.00, 'prawns-gongura', 'fresh-prawns-pickle', 'gongura-prawns-pickle');

-- Each offer has a dedicated cart SKU. Its two component SKUs own inventory.
-- The UUID suffixes are stable so running this catalogue import again does not duplicate it.
CREATE TEMPORARY TABLE `workbook_combo_offers` AS
WITH packs AS (
  SELECT p.`slug`, MIN(v.`id`) AS `variantId`
  FROM `Product` p
  JOIN `ProductVariant` v ON v.`productId` = p.`id`
  WHERE p.`status` = 'ACTIVE' AND p.`deletedAt` IS NULL AND v.`active` = true
    AND v.`weightGrams` = 1000
  GROUP BY p.`slug`
  HAVING COUNT(*) = 1
)
SELECT w.*,
  CONCAT('ea12c001-072f-4c27-b100-', LPAD(w.`position`, 12, '0')) AS `comboId`,
  CONCAT('ea12c002-072f-4c27-b100-', LPAD(w.`position`, 12, '0')) AS `productId`,
  CONCAT('ea12c003-072f-4c27-b100-', LPAD(w.`position`, 12, '0')) AS `offerVariantId`,
  CONCAT('/images/combos/', w.`image`, '.webp') AS `imageUrl`,
  JSON_ARRAY(JSON_OBJECT('variantId', firstPack.`variantId`, 'quantity', 1),
             JSON_OBJECT('variantId', secondPack.`variantId`, 'quantity', 1)) AS `components`
FROM `workbook_combos` w
JOIN packs firstPack ON firstPack.`slug` = w.`firstSlug`
JOIN packs secondPack ON secondPack.`slug` = w.`secondSlug`;

START TRANSACTION;

INSERT INTO `Category` (`id`, `name`, `slug`)
SELECT 'ea12c004-072f-4c27-b100-000000000000', 'Combos', 'combos'
WHERE EXISTS (SELECT 1 FROM `workbook_combo_offers`)
  AND NOT EXISTS (SELECT 1 FROM `Category` WHERE `slug` = 'combos');

INSERT INTO `Product` (`id`, `name`, `slug`, `description`, `status`, `categoryId`, `taxRate`, `specifications`, `metadata`, `updatedAt`)
SELECT o.`productId`, o.`name`, CONCAT('combo-', o.`slug`), '', 'ACTIVE', c.`id`, 0,
  JSON_OBJECT('Catalog purpose', 'Combo offer'),
  JSON_OBJECT('comboOffer', JSON_OBJECT('packageId', o.`comboId`, 'components', JSON_EXTRACT(o.`components`, '$'))),
  CURRENT_TIMESTAMP(3)
FROM `workbook_combo_offers` o
JOIN `Category` c ON c.`slug` = 'combos'
WHERE NOT EXISTS (SELECT 1 FROM `Product` p WHERE p.`id` = o.`productId`);

INSERT INTO `ProductVariant` (`id`, `productId`, `sku`, `title`, `price`, `mrp`, `weightGrams`, `attributes`, `active`)
SELECT o.`offerVariantId`, o.`productId`, CONCAT('AVA-COMBO-', UPPER(o.`slug`)), '2 × 1 kg', o.`price`, o.`price`, 2000, JSON_OBJECT(), true
FROM `workbook_combo_offers` o
WHERE NOT EXISTS (SELECT 1 FROM `ProductVariant` v WHERE v.`id` = o.`offerVariantId`);

INSERT INTO `ProductMedia` (`id`, `productId`, `url`, `alt`, `type`, `position`)
SELECT CONCAT('ea12c005-072f-4c27-b100-', LPAD(o.`position`, 12, '0')), o.`productId`,
  o.`imageUrl`, o.`name`, 'IMAGE', 0
FROM `workbook_combo_offers` o
WHERE NOT EXISTS (SELECT 1 FROM `ProductMedia` m WHERE m.`productId` = o.`productId`);

CREATE TEMPORARY TABLE `workbook_combo_settings` AS
SELECT hosts.`key`, o.`position`, JSON_OBJECT(
  'id', o.`comboId`, 'name', o.`name`, 'description', '', 'couponCode', '',
  'status', 'ACTIVE', 'components', JSON_EXTRACT(o.`components`, '$'),
  'fixedPrice', o.`price`, 'offerVariantId', o.`offerVariantId`, 'image', o.`imageUrl`, 'imageAlt', o.`name`,
  'updatedAt', DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.000Z')
) AS `offer`
FROM (
  SELECT 'combos:aavaruchi.in' AS `key`
  UNION ALL SELECT 'combos:www.aavaruchi.in'
  UNION ALL SELECT 'combos:localhost'
  UNION ALL SELECT 'combos:127.0.0.1'
) hosts
CROSS JOIN `workbook_combo_offers` o
LEFT JOIN `Setting` s ON s.`key` = hosts.`key`
WHERE s.`key` IS NULL
  OR (s.`encrypted` = false AND JSON_TYPE(s.`value`) = 'ARRAY'
    AND JSON_SEARCH(s.`value`, 'one', o.`comboId`, NULL, '$[*].id') IS NULL);

-- Retire the two old offers only if the replacement pair was resolved,
-- and the old offer still contains those same two packs at quantity one.
UPDATE `Setting` s JOIN `workbook_combo_offers` o ON o.`slug` = 'mango-tomato'
SET s.`value` = JSON_SET(s.`value`,
  REPLACE(JSON_UNQUOTE(JSON_SEARCH(s.`value`, 'one', '42fd350f-cb59-4d39-bd47-c8bfec2e4f67', NULL, '$[*].id')), '.id', '.status'), 'ARCHIVED'),
  s.`updatedAt` = CURRENT_TIMESTAMP(3)
WHERE s.`key` = 'combos:aavaruchi.in' AND s.`encrypted` = false
  AND JSON_SEARCH(s.`value`, 'one', '42fd350f-cb59-4d39-bd47-c8bfec2e4f67', NULL, '$[*].id') IS NOT NULL
  AND JSON_CONTAINS(s.`value`, JSON_ARRAY(JSON_OBJECT('id', '42fd350f-cb59-4d39-bd47-c8bfec2e4f67',
    'name', 'Veg Combo', 'status', 'ACTIVE', 'components', JSON_EXTRACT(o.`components`, '$'))));

UPDATE `Setting` s JOIN `workbook_combo_offers` o ON o.`slug` = 'mango-tomato'
SET s.`value` = JSON_SET(s.`value`,
  REPLACE(JSON_UNQUOTE(JSON_SEARCH(s.`value`, 'one', '251423bf-d14f-4dda-ba52-ad1e7b6f593a', NULL, '$[*].id')), '.id', '.status'), 'ARCHIVED'),
  s.`updatedAt` = CURRENT_TIMESTAMP(3)
WHERE s.`key` = 'combos:aavaruchi.in' AND s.`encrypted` = false
  AND JSON_SEARCH(s.`value`, 'one', '251423bf-d14f-4dda-ba52-ad1e7b6f593a', NULL, '$[*].id') IS NOT NULL
  AND JSON_CONTAINS(s.`value`, JSON_ARRAY(JSON_OBJECT('id', '251423bf-d14f-4dda-ba52-ad1e7b6f593a',
    'name', 'Veg Combo 1', 'status', 'ACTIVE', 'components', JSON_EXTRACT(o.`components`, '$'))));

INSERT INTO `Setting` (`key`, `value`, `encrypted`, `updatedAt`)
SELECT ordered.`key`, ordered.`offers`, false, CURRENT_TIMESTAMP(3)
FROM (
  SELECT r.`key`, JSON_EXTRACT(CONCAT('[', GROUP_CONCAT(r.`offer` ORDER BY r.`position` SEPARATOR ','), ']'), '$') AS `offers`
  FROM `workbook_combo_settings` r
  GROUP BY r.`key`
) ordered
ON DUPLICATE KEY UPDATE `value` = JSON_MERGE_PRESERVE(`Setting`.`value`, ordered.`offers`),
                        `updatedAt` = CURRENT_TIMESTAMP(3);

COMMIT;

DROP TEMPORARY TABLE `workbook_combo_settings`;
DROP TEMPORARY TABLE `workbook_combo_offers`;
DROP TEMPORARY TABLE `workbook_combos`;
