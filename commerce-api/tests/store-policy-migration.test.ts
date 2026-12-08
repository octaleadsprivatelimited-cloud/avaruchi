import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("applies the policy revision without losing other saved store settings", async () => {
  const persistence = new PrismaPersistence();
  const key = `storefront:policy-fixture-${crypto.randomUUID()}`;
  try {
    const before = { storeName: "Avaruchi", supportPhone: "0000000000", supportEmail: "old@example.com", logoUrl: "/uploads/existing-logo.webp", fssaiLicense: "12345678901234", codEnabled: false, primaryDomain: "aavaruchi.in", onlinePaymentDiscountEnabled: true, onlinePaymentDiscountValue: 7, deliveryCharge: 59, freeShippingThreshold: 999 };
    await persistence.db.setting.create({ data: { key, value: before } });
    const migration = await readFile(new URL("../prisma/migrations/20261016000000_aavaruchi_store_policy/migration.sql", import.meta.url), "utf8");
    const update = migration.slice(0, migration.indexOf("\nUPDATE `Category`"))
      .replace("`key` LIKE 'storefront:%'", "`key` = ?");
    await persistence.db.$executeRawUnsafe(update, key);
    const saved = (await persistence.db.setting.findUniqueOrThrow({ where: { key } })).value;
    expect(saved).toMatchObject({ storeName: "Aavaruchi", supportPhone: "", supportEmail: "contact@aavaruchi.in", manualDeliveryEnabled: true, deliveryCharge: 0, freeShippingThreshold: 0, deliveryMinDays: 4, deliveryMaxDays: 5, deliveryEstimateBasis: "ORDER", logoUrl: before.logoUrl, fssaiLicense: before.fssaiLicense, codEnabled: false, onlinePaymentDiscountEnabled: true, onlinePaymentDiscountValue: 7 });
  } finally {
    await persistence.db.setting.deleteMany({ where: { key } });
    await persistence.disconnect();
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("installs the two India delivery rates on the target store settings", async () => {
  const persistence = new PrismaPersistence();
  const key = `storefront:tiered-delivery-${crypto.randomUUID()}`;
  const alias = `${key}-alias`;
  const unrelated = `${key}-unrelated`;
  const before = {
    manualDeliveryEnabled: true, deliveryCharge: 99, freeShippingThreshold: 999,
    deliveryMinDays: 4, deliveryMaxDays: 5, deliveryEstimateBasis: "ORDER",
    supportEmail: "contact@example.com", codEnabled: false,
    seoDescription: "Homemade pickles from Hyderabad. Free delivery across India.",
  };
  try {
    await persistence.db.setting.createMany({ data: [key, alias, unrelated].map(key => ({ key, value: before })) });
    const migration = await readFile(new URL("../prisma/migrations/20261208010000_tiered_india_delivery/migration.sql", import.meta.url), "utf8");
    for (const statement of migration.split(";").map(sql => sql.trim()).filter(Boolean)) {
      const fixtureSql = statement.replace("`key` IN ('storefront:aavaruchi.in', 'storefront:www.aavaruchi.in')", "`key` IN (?, ?)");
      expect(fixtureSql).not.toBe(statement);
      await persistence.db.$executeRawUnsafe(fixtureSql, key, alias);
    }
    const expected = { ...before, weightBasedDelivery: { threshold: 1000, chargePerKg: 49 }, seoDescription: "Homemade pickles from Hyderabad." };
    for (const domain of [key, alias]) {
      expect((await persistence.db.setting.findUniqueOrThrow({ where: { key: domain } })).value).toEqual(expected);
    }
    expect((await persistence.db.setting.findUniqueOrThrow({ where: { key: unrelated } })).value).toEqual(before);
  } finally {
    await persistence.db.setting.deleteMany({ where: { key: { in: [key, alias, unrelated] } } });
    await persistence.disconnect();
  }
});
