-- Apply Aavaruchi's India delivery rates. New admin saves remain authoritative.
UPDATE `Setting`
SET `value` = JSON_SET(`value`,
  '$.manualDeliveryEnabled', JSON_EXTRACT('true', '$'),
  '$.deliveryCharge', 99,
  '$.weightBasedDelivery', JSON_OBJECT('threshold', 1000, 'chargePerKg', 49)
),
    `updatedAt` = CURRENT_TIMESTAMP(3)
WHERE `key` IN ('storefront:aavaruchi.in', 'storefront:www.aavaruchi.in')
  AND `encrypted` = false AND JSON_TYPE(`value`) = 'OBJECT';

-- Remove the obsolete delivery offer from the existing search description.
UPDATE `Setting`
SET `value` = JSON_SET(`value`, '$.seoDescription',
  TRIM(REPLACE(JSON_UNQUOTE(JSON_EXTRACT(`value`, '$.seoDescription')), 'Free delivery across India.', ''))
),
    `updatedAt` = CURRENT_TIMESTAMP(3)
WHERE `key` IN ('storefront:aavaruchi.in', 'storefront:www.aavaruchi.in')
  AND `encrypted` = false
  AND LOCATE('Free delivery across India.', JSON_UNQUOTE(JSON_EXTRACT(`value`, '$.seoDescription'))) > 0;
