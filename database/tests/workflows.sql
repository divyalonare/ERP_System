-- Runs only inside the isolated test schema after the sample records.
DO $$
DECLARE wh bigint; product bigint; so bigint; po bigint; doc bigint; line bigint;
        test_order bigint; second_product bigint;
BEGIN
    SELECT id INTO STRICT wh FROM warehouses WHERE name='Demo Central';
    SELECT id INTO STRICT product FROM products WHERE sku='DEMO-A5';
    SELECT id INTO STRICT so FROM sales_orders WHERE order_no='DEMO-SO';
    SELECT id INTO STRICT po FROM purchase_orders WHERE order_no='DEMO-PO';
    ASSERT EXISTS(SELECT FROM inventory WHERE warehouse_id=wh AND on_hand=5 AND reserved=1 AND available=4);
    ASSERT EXISTS(SELECT FROM low_stock WHERE on_hand=2);
    ASSERT EXISTS(SELECT FROM sales_balances WHERE id=so AND outstanding=200 AND payment_status='partially_paid');
    ASSERT EXISTS(SELECT FROM purchase_balances WHERE id=po AND outstanding=0);
    ASSERT (SELECT count(*) FROM roles)=4;
    ASSERT (SELECT count(*) FROM units)=5;

    BEGIN
        INSERT INTO payments(reference,sales_order_id,amount,method) VALUES('too much',so,201,'cash');
        RAISE EXCEPTION 'Accepted overpayment';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'Order not payable%' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO payments(reference,sales_order_id,amount,method) VALUES('DEMO-PAY2',so,1,'cash');
        RAISE EXCEPTION 'Accepted duplicate';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO goods_receipts(reference,order_id) VALUES('too many',po) RETURNING id INTO doc;
        INSERT INTO goods_receipt_items(order_id,document_id,order_item_id,qty)
        SELECT po,doc,id,1 FROM purchase_order_items WHERE order_id=po;
        RAISE EXCEPTION 'Accepted excess receipt';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'Quantity exceeds%' THEN RAISE; END IF;
    END;
    BEGIN
        INSERT INTO shipments(reference,order_id) VALUES('too many',so) RETURNING id INTO doc;
        INSERT INTO shipment_items(order_id,document_id,order_item_id,qty)
        SELECT so,doc,id,2 FROM sales_order_items WHERE order_id=so;
        RAISE EXCEPTION 'Accepted excess shipment';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'Quantity exceeds%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM adjust_stock(wh,product,-5,'loss','TEST-LOSS',NULL,'lost');
        RAISE EXCEPTION 'Consumed reserved stock';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    UPDATE sales_orders SET status='cancelled' WHERE id=so;
    ASSERT EXISTS(SELECT FROM inventory WHERE warehouse_id=wh AND available=5 AND reserved=0);
    ASSERT EXISTS(SELECT FROM sales_balances WHERE id=so AND outstanding=120);

    INSERT INTO returns(reference,sales_order_id,reason) VALUES('R1',so,'unopened') RETURNING id INTO doc;
    INSERT INTO return_items(return_id,product_id,qty,resalable,amount) VALUES(doc,product,1,true,80);
    INSERT INTO returns(reference,sales_order_id,reason) VALUES('R2',so,'damaged') RETURNING id INTO doc;
    INSERT INTO return_items(return_id,product_id,qty,settlement,amount) VALUES(doc,product,1,'refund',80);
    ASSERT EXISTS(SELECT FROM inventory WHERE warehouse_id=wh AND available=6);
    ASSERT EXISTS(SELECT FROM sales_balances WHERE id=so AND outstanding=40 AND refunded=80);
    INSERT INTO returns(reference,purchase_order_id,reason) VALUES('R3',po,'supplier recall') RETURNING id INTO doc;
    INSERT INTO return_items(return_id,product_id,qty,amount) VALUES(doc,product,1,50);
    ASSERT EXISTS(SELECT FROM inventory WHERE warehouse_id=wh AND available=5);
    BEGIN
        INSERT INTO returns(reference,sales_order_id,reason) VALUES('R4',so,'excess') RETURNING id INTO doc;
        INSERT INTO return_items(return_id,product_id,qty,amount) VALUES(doc,product,2,0);
        RAISE EXCEPTION 'Accepted excess return';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM NOT LIKE 'Invalid returned%' THEN RAISE; END IF;
    END;

    INSERT INTO products(name,sku,category_id,unit_id,purchase_price,selling_price)
    SELECT 'Pen','TEST-PEN',category_id,unit_id,5,10 FROM products WHERE id=product RETURNING id INTO second_product;
    INSERT INTO sales_orders(customer_id,warehouse_id)
    SELECT customer_id,wh FROM sales_orders WHERE id=so RETURNING id INTO test_order;
    INSERT INTO sales_order_items(order_id,product_id,qty,unit_price,discount,tax)
    VALUES(test_order,product,2,80,10,5),(test_order,second_product,1,10,0,0);
    BEGIN
        UPDATE sales_orders SET status='confirmed' WHERE id=test_order;
        RAISE EXCEPTION 'Accepted oversale';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    ASSERT EXISTS(SELECT FROM inventory WHERE warehouse_id=wh AND product_id=product AND reserved=0);
    PERFORM adjust_stock(wh,second_product,1,'adjust','opening',NULL,'count');
    UPDATE sales_orders SET status='confirmed' WHERE id=test_order;
    INSERT INTO shipments(reference,order_id) VALUES('final',test_order) RETURNING id INTO doc;
    INSERT INTO shipment_items(order_id,document_id,order_item_id,qty)
    SELECT test_order,doc,id,qty FROM sales_order_items WHERE order_id=test_order;
    ASSERT EXISTS(SELECT FROM sales_orders WHERE id=test_order AND status='shipped');
    ASSERT EXISTS(SELECT FROM sales_balances WHERE id=test_order AND outstanding=165);
    ASSERT NOT EXISTS(SELECT FROM inventory i JOIN stock_movements m ON i.id=m.inventory_id
        GROUP BY i.id HAVING sum(m.on_hand_delta)<>i.on_hand OR sum(m.reserved_delta)<>i.reserved);
END $$;
