#!/usr/bin/env node
/**
 * Fills the MinIO bucket with a handful of objects, so the S3 tree has something to show:
 * three prefixes, ten files, several content types.
 *
 * Uses the same @aws-sdk/client-s3 the extension uses, so a stand that seeds correctly is a
 * stand the extension can read.
 *
 *   node scripts/stand/seed-s3.js [endpoint] [accessKey] [secretKey] [bucket]
 */
const { S3Client, CreateBucketCommand, PutObjectCommand, HeadBucketCommand } = require("@aws-sdk/client-s3");

const endpoint = process.argv[2] || "http://127.0.0.1:59000";
const accessKeyId = process.argv[3] || "airdb";
const secretAccessKey = process.argv[4] || "airdb-secret";
const bucket = process.argv[5] || "demo";

const client = new S3Client({
    endpoint,
    region: "us-east-1",
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
});

const json = (value) => JSON.stringify(value, null, 2);

const objects = [
    {
        key: "README.md",
        type: "text/markdown",
        body: `# Demo bucket

Ten objects for trying the S3 browser: three prefixes, a few content types.
`,
    },
    {
        key: "data/customers.json",
        type: "application/json",
        body: json([
            { id: 1, name: "acme", country: "DE", active: true },
            { id: 2, name: "globex", country: "FR", active: true },
            { id: 3, name: "initech", country: "NL", active: false },
        ]),
    },
    {
        key: "data/orders.csv",
        type: "text/csv",
        body: `order_id,customer,total,status,created_at
A-1001,acme,188.90,paid,2026-03-16T09:12:00Z
A-1002,globex,349.00,shipped,2026-03-16T13:40:00Z
A-1003,initech,1290.00,pending,2026-03-17T07:25:00Z
A-1004,umbrella,59.90,refunded,2026-03-17T18:02:00Z
A-1005,acme,228.50,paid,2026-03-18T10:55:00Z
`,
    },
    {
        key: "data/events.ndjson",
        type: "application/x-ndjson",
        body: [
            { ts: "2026-03-18T10:00:00Z", level: "info", event: "login", user: "acme" },
            { ts: "2026-03-18T10:01:12Z", level: "warn", event: "retry", user: "globex" },
            { ts: "2026-03-18T10:02:40Z", level: "error", event: "timeout", user: "initech" },
        ].map((line) => JSON.stringify(line)).join("\n") + "\n",
    },
    {
        key: "data/inventory.yaml",
        type: "application/yaml",
        body: `warehouse: berlin
items:
  - sku: KB-001
    stock: 42
  - sku: MS-002
    stock: 0
`,
    },
    {
        key: "reports/2026-03-summary.json",
        type: "application/json",
        body: json({
            period: "2026-03",
            orders: 5,
            revenue: 2116.3,
            refunds: 1,
            top_customer: "acme",
        }),
    },
    {
        key: "reports/2026-03-summary.txt",
        type: "text/plain",
        body: `March 2026
orders: 5
revenue: 2116.30
refunds: 1
`,
    },
    {
        key: "backup/products.sql",
        type: "application/sql",
        body: `-- snapshot of the products table
CREATE TABLE products (sku text, name text, price numeric, stock integer);
INSERT INTO products VALUES ('KB-001', 'Mechanical keyboard', 129.0, 42);
INSERT INTO products VALUES ('MS-002', 'Wireless mouse', 59.9, 0);
`,
    },
    {
        key: "logs/app-2026-03-18.log",
        type: "text/plain",
        body: `2026-03-18T10:00:00Z INFO  server started on :8080
2026-03-18T10:01:12Z WARN  slow query 1240ms
2026-03-18T10:02:40Z ERROR upstream timeout after 3 retries
`,
    },
    {
        key: "logs/app-2026-03-17.log",
        type: "text/plain",
        body: `2026-03-17T22:14:00Z INFO  nightly backup finished in 41s
2026-03-17T22:15:03Z INFO  retention pass removed 12 objects
`,
    },
];

async function ensureBucket() {
    try {
        await client.send(new HeadBucketCommand({ Bucket: bucket }));
        return false;
    } catch {
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
        return true;
    }
}

async function main() {
    const created = await ensureBucket();
    console.log(`${created ? "created" : "reusing"} bucket ${bucket}`);

    for (const object of objects) {
        await client.send(new PutObjectCommand({
            Bucket: bucket,
            Key: object.key,
            Body: object.body,
            ContentType: object.type,
        }));
        console.log(`  put ${object.key} (${Buffer.byteLength(object.body)} bytes)`);
    }

    console.log(`${objects.length} objects in s3://${bucket}`);
}

main().catch((error) => {
    console.error(error.message || error);
    process.exit(1);
});
