CREATE DOMAIN quantity AS numeric(16,3) CHECK (VALUE >= 0 AND VALUE <> 'NaN');
CREATE DOMAIN money_amount AS numeric(18,2) CHECK (VALUE >= 0 AND VALUE <> 'NaN');
CREATE TABLE categories (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    name text UNIQUE NOT NULL CHECK (btrim(name) <> ''),
    description text
);
CREATE TABLE units (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    name text UNIQUE NOT NULL,
    symbol text UNIQUE NOT NULL
);
CREATE TABLE products (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    name text NOT NULL CHECK (btrim(name) <> ''),
    sku text UNIQUE NOT NULL CHECK (sku = btrim(sku) AND sku <> ''),
    barcode text UNIQUE,
    category_id bigint NOT NULL REFERENCES categories,
    unit_id bigint NOT NULL REFERENCES units,
    description text,
    image_url text,
    purchase_price money_amount NOT NULL,
    selling_price money_amount NOT NULL,
    minimum_stock quantity NOT NULL DEFAULT 0,
    is_active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX product_sku_ci ON products(lower(sku));
CREATE INDEX product_name_search ON products(lower(name) text_pattern_ops);
