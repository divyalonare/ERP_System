# Mini ERP

Inventory, purchase and order management with React, Express and PostgreSQL.

## Interface

![Mini ERP administrator dashboard with order trends and warehouse stock](screenshots/dashboard.png)

The administrator dashboard compares sales and purchases over 3, 6 or 12 months. Select a detailed report to review products, inventory movements or outstanding balances. The available pages depend on the signed-in user's permissions.

![Low stock and searchable top-selling products report](screenshots/reports.png)

<details>
<summary>Sign-in and inventory screens</summary>

![Sign-in screen](screenshots/login.png)

![Warehouse inventory with available and reserved quantities](screenshots/inventory.png)

</details>

## Architecture

React Router selects the workspace page. React uses Fetch to call Express with a bearer token. The API verifies the session and checks the user's current permissions. PostgreSQL stores business records, calculates balances and applies stock movements within the originating transaction.

| Workflow | Implementation |
| --- | --- |
| Accounts and access | JWT, bcrypt, revocable sessions, role permissions and activity logs |
| Catalog and contacts | Products, images, categories, units, supplier and customer profiles |
| Purchasing | Draft, approval, partial or complete receipts and supplier payments |
| Inventory | Warehouse balances, adjustments, loss, damage and approved transfers |
| Sales | Draft, reservation, shipment, delivery, invoices and customer payments |
| Returns | Quantity limits, product condition, stock changes, refunds and credits |
| Monitoring | Charts, searchable reports, alerts and daily payment reminders |

Use **Download PDF** on a purchase order or issued invoice to generate a PDF locally with jsPDF. **Print / Save PDF** opens the browser print dialog and is recommended for names outside the built-in PDF font character set.

## Local database setup

Tested with PostgreSQL 18 and Node.js 24. Start PostgreSQL. In pgAdmin connect to the maintenance database and run `CREATE DATABASE mini_erp;` once if it does not already exist. Use a database owner account for setup. The migration runner needs permission to create tables, functions and triggers. The test command also needs permission to create a schema.

Create `backend/.env` locally. Replace the example values with your own. Keep this file out of Git.

```dotenv
PORT=5000
PGHOST=localhost
PGPORT=5432
PGDATABASE=mini_erp
PGUSER=your_local_database_owner
PGPASSWORD="replace-with-your-password"
```

Before starting the API, generate a secret with `node -e "console.log(require('node:crypto').randomBytes(64).toString('hex'))"`. Add the output as `JWT_SECRET` in `backend/.env` and set `JWT_EXPIRES_IN=1h`.

From the repository root in PowerShell run

```powershell
Set-Location backend
npm ci
npm run db:setup
npm run db:test
```

The setup command applies numbered migrations and seeds the four roles, their permissions and five units. It records checksums in schema_migrations. Add a new numbered migration for future changes. Each run uses a single transaction. Tests use a temporary schema named erp_test in the configured database and roll back.

For sample orders and warehouse movements, run `npm run db:demo` once on a development database. Repeating it skips applied files. Demo records use a disabled operator account and do not provide login access.

## Initial application administrator

From the backend directory in PowerShell use a private password of at least 12 characters and at most 72 UTF-8 bytes. The command creates a new account and assigns the Admin role. Existing email addresses are rejected. The PostgreSQL login is separate.

```powershell
$credential = Get-Credential -Message "Enter your ERP email as the username and choose a password"
if ($credential) {
    try {
        $env:ADMIN_EMAIL = $credential.UserName
        $env:ADMIN_PASSWORD = $credential.GetNetworkCredential().Password
        npm run db:admin
    } finally {
        Remove-Item Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
        Remove-Variable credential
    }
}
```

The script hashes the password with bcrypt. The API checks current role permissions on protected business routes.

## Run locally

Start the backend with `npm run dev` from backend. In a second terminal run `npm ci` and `npm run dev` from frontend. Open http://localhost:5173. GET /api/health on port 5000 checks database connectivity.

## Database conventions

- Each order uses one warehouse. Prices, tax and discount amounts are captured per line. Monetary values use two decimal places and quantities use three.
- Accept purchase receipts against approved orders. Confirming sales reserves stock. Shipment lines deduct physical and reserved quantities. Cancelling releases the unshipped remainder.
- Use a single checked-out pg client and one transaction per business operation, including the header, lines, activity logs and notifications. Supply stable unique references on retries. Inventory triggers write movements automatically. Use adjust_stock for counts, damage and loss.
- Transfers deduct on dispatch and add on receipt. Approval requires an approver ID. The default permissions assign approvals to Admin. The API must check permissions before changing status.
- sales_balances and purchase_balances calculate balances against the whole order. Cancellation retains only fulfilled value. A return credit reduces the outstanding amount. A refund records money returned against a payment. low_stock lists tracked inventory at or below the product threshold.

## Authentication API

Set JWT_SECRET to a private random value in backend/.env and JWT_EXPIRES_IN to 1h. Generate a secret locally with node -e "console.log(require('node:crypto').randomBytes(64).toString('hex'))". Run npm run db:setup before starting the backend.

| Method | Path | Request | Success |
|---|---|---|---|
| POST | /api/auth/login | JSON with email and password | 200 with token and user |
| GET | /api/auth/me | Authorization header with Bearer token | 200 with user, roles and permissions |
| POST | /api/auth/logout | Authorization header with Bearer token | 200 and current session revoked |

Invalid login input returns 400. Invalid credentials, inactive accounts and invalid sessions return 401. From backend run node --env-file=.env --test tests/auth.test.js for the isolated authentication workflow.

## Dashboard and records

After login open /dashboard. The interface fetches GET /api/dashboard with a Bearer token. The response limits order history, totals and stock data to the current permissions. Stock value uses physical quantity times product purchase price. Monthly order values exclude drafts and unapproved orders and retain fulfilled amounts on cancellation.

The GET endpoints under /api include products, customers, suppliers, sales, purchases, inventory, warehouses and payments. Each requires its corresponding permission. GET /api/notifications returns the current user's notifications. PATCH /api/notifications/read marks their unread notifications as read.

## User management

Sign in as Admin and open /users. Send the bearer token with every request. User and role IDs are strings. Read the available IDs and permission codes from GET /api/users.

| Method | Path | Body or response |
|---|---|---|
| GET | /api/users | Users, roles, permissions and 200 latest activity events |
| POST | /api/users | full_name, email, password and roles (array of role IDs) |
| PUT | /api/users/:id | full_name, email and roles (complete replacement) |
| PATCH | /api/users/:id/status | is_active (boolean) |
| PUT | /api/users/roles/:id/permissions | permissions (complete array of permission codes) |

Initial passwords require at least 12 characters and at most 72 UTF-8 bytes. Deactivating an account revokes its sessions. Another administrator must change your roles or deactivate you. The three core management permissions remain assigned to Admin. The disabled demo operator is read-only. Role grants apply to every user with that role on subsequent requests.

Run node --env-file=.env --test tests/auth.test.js tests/users.test.js from backend to check authentication and account administration in rollback-only transactions.

## Products, categories and units

Use the Products, Categories and Units pages in the sidebar. Category and unit product counts open a filtered list. Click a product name for details. The web client filters, sorts and paginates the loaded records locally.

Send a Bearer token on all endpoints. Products use products.read or products.manage for viewing and products.manage for writing. Product readers can look up categories and units. Changes to those lists require categories.manage or units.manage respectively. Purchase prices are included for products.manage, purchases.read or dashboard.full.

| Endpoint | Methods | Behavior |
|---|---|---|
| /api/categories | GET, POST | List with product counts or create using name and optional description |
| /api/units | GET, POST | List with product counts or create using name and symbol |
| /api/categories/:id, /api/units/:id | PUT, DELETE | Replace details or delete an unused record |
| /api/products | GET, POST | List products or create an active product |
| /api/products/:id | GET, PUT, DELETE | Read, update details or deactivate without deleting history |
| /api/products/:id/status | PATCH | Send a boolean is_active to change availability |

For product creation and editing send name, sku, category_id, unit_id, purchase_price, selling_price and minimum_stock. Barcode (barcode) and description are optional. Send JSON without an image or multipart/form-data with an image field. Omit the file on update to keep the current image, or send remove_image=true to clear it. Images must be JPEG, PNG or WebP up to 3 MB and 16 megapixels. The API stores a resized WebP preview up to 320 pixels as a data URL in products.image_url.

Successful creates return 201 and an ID. Updates return 200. Validation errors return 400, missing records 404, and duplicate values or references preventing deletion 409. Run node --env-file=.env --test tests/*.test.js from backend to test all modules.

## Suppliers and customers

Open Suppliers or Customers and select a name to see the profile, orders and payment history. The balance uses the same order-level views as the dashboard. Drafts and pending approvals do not count toward amounts due. Deactivation preserves the profile and all transactions.

Use /api/suppliers with suppliers.manage or /api/customers with customers.manage. Both require a Bearer token. These permissions include access to the respective contact history and balances.

| Method | Path relative to the collection | Result |
|---|---|---|
| GET | / | Contact list with order count and outstanding amount |
| GET | /:id | Contact, orders, payments and outstanding amount |
| POST | / | Create a contact and return it with status 201 |
| PUT | /:id | Replace contact fields, keeping the current status |
| PATCH | /:id/status | Set is_active to true or false |

POST and PUT accept JSON with name (required), email, phone and address. Suppliers also accept contact_person and gst_number. Optional fields omitted on PUT are cleared. GST numbers are normalized to uppercase and checked for length and uniqueness. Invalid input returns 400, missing profiles 404 and duplicate GST numbers 409. Every successful write records an activity event.

## Purchases and warehouses

Apply npm run db:setup from backend before starting the API. Migration 013 adds a unique request_id for draft retries. All endpoints require Bearer authentication. The default Inventory Manager can add and edit warehouses. The Purchase Manager creates drafts, submits them and receives goods. Admin approves orders. Open an order and select Print / Save PDF to use browser printing.

| Method | Path | Purpose |
|---|---|---|
| GET, POST | /api/warehouses | List warehouses or create one with name and optional address |
| PUT | /api/warehouses/:id | Edit name and address |
| GET | /api/purchases | Purchase history |
| GET | /api/purchases/options | Active suppliers, products, warehouses and current order date |
| POST | /api/purchases | Create a numbered draft |
| GET, PUT | /api/purchases/:id | Read order details or replace draft lines |
| PUT | /api/purchases/:id/status | Change status using pending_approval, approved or cancelled |
| POST | /api/purchases/:id/receipts | Post a partial or complete delivery |

Drafts accept supplier_id, warehouse_id, order_date (YYYY-MM-DD), optional expected_delivery and a nonempty items array. Each line takes product_id, qty, unit_price, discount and tax. Discount and tax are currency amounts per line. Supply a unique UUID request_id on creation and reuse it on retries to prevent duplicate drafts. PostgreSQL generates order numbers and calculates line totals.

A receipt takes a unique reference and an items array of order_item_id and qty pairs. Use the line IDs returned by the order detail endpoint. One transaction records the receipt, stock movements, notification and activity event. The trigger derives partially_received or received. Cancellation after partial receipt retains delivered quantities. Order numbers may contain gaps after failed or rolled-back transactions.

## Inventory and warehouse transfers

Run npm run db:setup from backend to apply migration 014. Open Inventory for stock, movement history and transfers. All routes below require a Bearer token and inventory.read. The transfer tab requires transfers.manage or transfers.approve.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/inventory | Physical, reserved and available balances by product and warehouse |
| GET | /api/inventory/options | Warehouses and active product choices |
| GET | /api/inventory/movements | Transaction history including physical and reserved changes |
| POST | /api/inventory/adjustments | Record a count adjustment, damage or loss with inventory.adjust |
| GET | /api/inventory/transfers | Transfer history, products and operators |
| POST | /api/inventory/transfers | Submit a pending transfer with transfers.manage |
| PUT | /api/inventory/transfers/:id/status | Approve, dispatch, receive or cancel a transfer |

An adjustment requires warehouse_id, product_id, kind (increase, decrease, loss or damage), a positive qty, reference and reason. The server applies the sign. A transfer requires source_id, destination_id, a unique transfer_no and an items array of product_id and qty pairs. Keep the same reference when retrying. Quantities accept up to three decimal places.

Admin approves pending transfers with status approved. Inventory Manager dispatches with in_transit and confirms delivery with received. Either can cancel before dispatch using cancelled. Approval does not reserve stock. Dispatch checks availability again and deducts the source. Only receipt adds destination stock. A failed line rolls back the whole operation. Conflicting transitions, duplicate references and insufficient stock return 409.

Low-stock alerts are stored for active users with inventory.adjust or dashboard.full when tracked balances cross the product minimum, start low, or become low after a threshold change. Transfer events notify other active transfer managers and approvers. Refresh the workspace to load recent changes.

## Sales orders

All routes require sales.read. The Sales Executive role can complete the workflow. Admin has read access by default.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | /api/sales | List sales history |
| GET | /api/sales/:id | View an order |
| GET | /api/sales/options | Load customers, warehouses and products |
| GET | /api/sales/availability/:warehouse | Check available quantities |
| POST | /api/sales | Create a draft |
| PUT | /api/sales/:id | Edit a draft |
| PUT | /api/sales/:id/status | Set status to confirmed, processing, delivered or cancelled |
| POST | /api/sales/:id/shipments | Record a partial or full shipment |
| POST | /api/sales/:id/invoice | Issue or retrieve the numbered invoice |

Use sales.create for draft entry, confirmation and cancellation. Send customer_id, warehouse_id, order_date and items containing product_id, qty, unit_price, discount and tax. Discounts and taxes are amounts per line. Reuse the same request_id UUID when retrying creation.

Confirmation checks and reserves available stock. Use sales.ship for processing, shipment and delivery. Send a shipment reference and items containing order_item_id and qty. Shipment quantities determine whether the order is partially or fully shipped.

Users with invoices.create can issue an invoice after full shipment or delivery. If a partially shipped order is cancelled, only shipped quantities are billed. The saved invoice retains the original customer and product details. Use Print / Save PDF from the invoice view.

## Payments

Sales Executives record customer payments and Purchase Managers record supplier payments. Each sees their own payment category. Admin can review both categories and print receipts. This module records payments already made and does not move money.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | /api/payments/orders | List eligible orders with totals, paid amounts, credits, balances and payment status |
| GET | /api/payments | List payment history and receipt details |
| POST | /api/payments | Record a payment and return its receipt |

Example request body

~~~json
{"type":"customer","order_id":"12","amount":"125.50","method":"upi","reference":"UPI-123456"}
~~~

Use customer with a sales order ID or supplier with a purchase order ID. Choose cash, bank_transfer, upi or cheque. Enter a unique reference and a positive amount up to the outstanding balance with at most two decimal places. If the connection drops, check history before retrying with the same reference. Duplicate references and overpayments return 409.

Open Payments, select Record payment beside an eligible order, then save. To reprint, open Payment history and select Receipt. Existing payments use the party name available when migration 016 ran.

## Returns

GET /api/returns returns history for readable order types and eligible products for sales.returns or purchases.returns. Open Returns and choose Return product on a shipped sales line or received purchase line. Each reference covers one product, condition and settlement.

POST /api/returns accepts the following example body.

~~~json
{"type":"sales","order_id":"12","product_id":"3","qty":"1","reference":"RET-101","reason":"Wrong product","resalable":true,"settlement":"credit"}
~~~

Use sales or purchases. Use resalable false for supplier returns and unsalable customer goods. Supplier returns deduct available stock from the original warehouse. Resalable customer returns replenish it. The server calculates the amount from the original discounted and taxed line, allowing for rounding on earlier partial returns.

Choose credit to apply credit to the original order or refund to record money already returned. Refunds cannot exceed unrefunded payments. The system records settlements without moving money. Check history before retrying with the same unique reference.

## Order and inventory reports

| Method | Endpoint | Result |
| --- | --- | --- |
| GET | /api/reports/sales | Sales orders, customer, status, total and balance |
| GET | /api/reports/purchases | Purchase orders, supplier, status, total and balance |
| GET | /api/reports/inventory | Warehouse balances, SKU, available stock and minimum |

POST /api/sales/:id/returns uses the sales order in the URL. Send the return fields above without type or order_id.

## Dashboard reports

GET /api/dashboard lists allowed report keys in reports. GET /api/dashboard/reports/{key} loads one report. Admin with dashboard.full can access all six.

| Key | Permission | Calculation |
| --- | --- | --- |
| sellers | sales.read | All-time quantities shipped less customer returns, ranked by net quantity |
| categories | inventory.read | On-hand, reserved and available quantities grouped by category and unit |
| warehouses | inventory.read | Stock grouped by warehouse and unit |
| movements | inventory.read | Physical and reserved stock changes, newest first |
| customers | sales.read | Open sales balances grouped by customer |
| suppliers | purchases.read | Open purchase balances grouped by supplier |

The 3, 6 and 12 month selector changes the order value chart only. Monthly figures use order dates and exclude drafts and purchases awaiting approval. Cancelled orders retain fulfilled value only. Warehouse stock value uses on-hand quantity at current purchase price. Low stock uses available quantity at or below the product minimum.

## Notifications

Apply migration 017 with npm run db:setup from backend. GET /api/notifications returns the signed-in user's inbox. GET /api/notifications/unread returns the unread count. PATCH /api/notifications/:id/read marks one alert as read. PATCH /api/notifications/read marks all current alerts as read. Both return 204 on success.

The bell and inbox refresh on navigation, when the tab becomes visible and every minute while visible. Payment reminders come from live outstanding orders. Each customer or supplier order appears once for users with the corresponding payment permission or payments.read. Acknowledgement lasts until the next database calendar day. Settled balances disappear on refresh. Reminders are in-app only.
