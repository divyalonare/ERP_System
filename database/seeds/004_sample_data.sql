-- Demonstration records use a disabled actor with no usable credential.
DO $$
DECLARE actor bigint; wh bigint; dest bigint; product bigint; category bigint;
        supplier bigint; customer bigint; po bigint; so bigint; line bigint; doc bigint;
BEGIN
    INSERT INTO users(full_name,email,password_hash,is_active)
    VALUES ('Demo operator','demo@example.invalid','!',false) RETURNING id INTO actor;
    INSERT INTO categories(name) VALUES ('Demo stationery') RETURNING id INTO category;
    INSERT INTO products(name,sku,category_id,unit_id,purchase_price,selling_price,minimum_stock)
    SELECT 'A5 notebook','DEMO-A5',category,id,50,80,2 FROM units WHERE symbol='pcs' RETURNING id INTO product;
    INSERT INTO warehouses(name) VALUES ('Demo Central') RETURNING id INTO wh;
    INSERT INTO warehouses(name) VALUES ('Demo Branch') RETURNING id INTO dest;
    INSERT INTO suppliers(name) VALUES ('Demo Paper Mill') RETURNING id INTO supplier;
    INSERT INTO customers(name) VALUES ('Demo Bookshop') RETURNING id INTO customer;

    INSERT INTO purchase_orders(order_no,supplier_id,warehouse_id,created_by)
    VALUES ('DEMO-PO',supplier,wh,actor) RETURNING id INTO po;
    INSERT INTO purchase_order_items(order_id,product_id,qty,unit_price)
    VALUES (po,product,10,50) RETURNING id INTO line;
    UPDATE purchase_orders SET status='pending_approval' WHERE id=po;
    UPDATE purchase_orders SET status='approved',approved_by=actor WHERE id=po;
    INSERT INTO goods_receipts(reference,order_id,actor_id) VALUES ('DEMO-GR1',po,actor) RETURNING id INTO doc;
    INSERT INTO goods_receipt_items(order_id,document_id,order_item_id,qty) VALUES(po,doc,line,6);
    INSERT INTO goods_receipts(reference,order_id,actor_id) VALUES ('DEMO-GR2',po,actor) RETURNING id INTO doc;
    INSERT INTO goods_receipt_items(order_id,document_id,order_item_id,qty) VALUES(po,doc,line,4);
    INSERT INTO payments(reference,purchase_order_id,amount,method) VALUES('DEMO-PAY1',po,500,'bank_transfer');

    INSERT INTO sales_orders(order_no,customer_id,warehouse_id,created_by)
    VALUES ('DEMO-SO',customer,wh,actor) RETURNING id INTO so;
    INSERT INTO sales_order_items(order_id,product_id,qty,unit_price)
    VALUES (so,product,4,80) RETURNING id INTO line;
    UPDATE sales_orders SET status='confirmed' WHERE id=so;
    INSERT INTO shipments(reference,order_id,actor_id) VALUES ('DEMO-SH1',so,actor) RETURNING id INTO doc;
    INSERT INTO shipment_items(order_id,document_id,order_item_id,qty) VALUES(so,doc,line,3);
    INSERT INTO payments(reference,sales_order_id,amount,method) VALUES('DEMO-PAY2',so,120,'upi');

    INSERT INTO stock_transfers(transfer_no,source_id,destination_id)
    VALUES ('DEMO-TR',wh,dest) RETURNING id INTO doc;
    INSERT INTO stock_transfer_items(transfer_id,product_id,qty) VALUES(doc,product,2);
    UPDATE stock_transfers SET status='approved',approved_by=actor WHERE id=doc;
    UPDATE stock_transfers SET status='in_transit' WHERE id=doc;
    UPDATE stock_transfers SET status='received' WHERE id=doc;
END $$;

-- A second purchase is still open. Its sale is fully shipped and paid.
DO $$
DECLARE wh bigint; product bigint; po bigint; so bigint; doc bigint;
BEGIN
    SELECT id INTO STRICT wh FROM warehouses WHERE name='Demo Branch';
    INSERT INTO products(name,sku,category_id,unit_id,purchase_price,selling_price,minimum_stock)
    SELECT 'Black pen','DEMO-PEN',category_id,unit_id,5,10,3 FROM products WHERE sku='DEMO-A5'
    RETURNING id INTO product;
    INSERT INTO purchase_orders(order_no,supplier_id,warehouse_id)
    SELECT 'DEMO-PO2',supplier_id,wh FROM purchase_orders WHERE order_no='DEMO-PO' RETURNING id INTO po;
    INSERT INTO purchase_order_items(order_id,product_id,qty,unit_price) VALUES(po,product,20,5);
    UPDATE purchase_orders SET status='pending_approval' WHERE id=po;
    UPDATE purchase_orders SET status='approved',approved_by=(SELECT id FROM users WHERE email='demo@example.invalid') WHERE id=po;
    INSERT INTO goods_receipts(reference,order_id) VALUES ('DEMO-GR3',po) RETURNING id INTO doc;
    INSERT INTO goods_receipt_items(order_id,document_id,order_item_id,qty)
    SELECT po,doc,id,12 FROM purchase_order_items WHERE order_id=po;
    INSERT INTO payments(reference,purchase_order_id,amount,method) VALUES('DEMO-PAY3',po,60,'cash');
    INSERT INTO sales_orders(order_no,customer_id,warehouse_id,invoice_no)
    SELECT 'DEMO-SO2',customer_id,wh,'DEMO-INV2' FROM sales_orders WHERE order_no='DEMO-SO' RETURNING id INTO so;
    INSERT INTO sales_order_items(order_id,product_id,qty,unit_price) VALUES(so,product,5,10);
    UPDATE sales_orders SET status='confirmed' WHERE id=so;
    INSERT INTO shipments(reference,order_id) VALUES('DEMO-SH2',so) RETURNING id INTO doc;
    INSERT INTO shipment_items(order_id,document_id,order_item_id,qty)
    SELECT so,doc,id,5 FROM sales_order_items WHERE order_id=so;
    UPDATE sales_orders SET status='delivered' WHERE id=so;
    INSERT INTO payments(reference,sales_order_id,amount,method) VALUES('DEMO-PAY4',so,50,'cash');
END $$;
