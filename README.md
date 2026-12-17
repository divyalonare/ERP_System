# Mini ERP

Inventory, purchase and order management with React, Express and PostgreSQL.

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

The script hashes the password with bcrypt. Login and authorization APIs are pending.

## Run locally

Start the backend with `npm run dev` from backend. In a second terminal run `npm ci` and `npm run dev` from frontend. Open http://localhost:5173. GET /api/health on port 5000 checks database connectivity.

## Database conventions

- Each order uses one warehouse. Prices, tax and discount amounts are captured per line. Monetary values use two decimal places and quantities use three.
- Accept purchase receipts against approved orders. Confirming sales reserves stock. Shipment lines deduct physical and reserved quantities. Cancelling releases the unshipped remainder.
- Use a single checked-out pg client and one transaction per business operation, including the header, lines, activity logs and notifications. Supply stable unique references on retries. Inventory triggers write movements automatically. Use adjust_stock for counts, damage and loss.
- Transfers deduct on dispatch and add on receipt. Approval requires an approver ID. The default permissions assign approvals to Admin. The API must check permissions before changing status.
- sales_balances and purchase_balances calculate balances against the whole order. Cancellation retains only fulfilled value. A return credit reduces the outstanding amount. A refund records money returned against a payment. low_stock lists tracked inventory at or below the product threshold.
