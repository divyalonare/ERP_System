INSERT INTO permissions(code) VALUES
('categories.manage'),
('customers.manage'),
('dashboard.full'),
('inventory.adjust'),
('inventory.read'),
('invoices.create'),
('payments.customer'),
('payments.read'),
('payments.supplier'),
('permissions.manage'),
('products.manage'),
('products.read'),
('purchases.approve'),
('purchases.create'),
('purchases.read'),
('purchases.receive'),
('purchases.returns'),
('reports.read'),
('roles.manage'),
('sales.create'),
('sales.read'),
('sales.returns'),
('sales.ship'),
('suppliers.manage'),
('transfers.approve'),
('transfers.manage'),
('units.manage'),
('users.manage'),
('warehouses.manage');

INSERT INTO role_permissions(role_id,permission_id)
SELECT r.id,p.id FROM roles r CROSS JOIN permissions p WHERE
(r.name='Admin' AND p.code IN (
    'users.manage','roles.manage','permissions.manage','products.read','products.manage','categories.manage','units.manage','suppliers.manage','customers.manage','purchases.read','purchases.approve','sales.read','inventory.read','transfers.approve','reports.read','dashboard.full','payments.read'))
OR (r.name='Inventory Manager' AND p.code IN (
    'products.read','products.manage','categories.manage','units.manage','inventory.read','inventory.adjust','warehouses.manage','transfers.manage'))
OR (r.name='Sales Executive' AND p.code IN (
    'customers.manage','products.read','inventory.read','sales.create','sales.read','sales.ship','sales.returns','invoices.create','payments.customer'))
OR (r.name='Purchase Manager' AND p.code IN (
    'suppliers.manage','products.read','purchases.create','purchases.read','purchases.receive','purchases.returns','payments.supplier'));
