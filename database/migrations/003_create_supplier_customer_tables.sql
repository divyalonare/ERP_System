CREATE TABLE suppliers (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    name text NOT NULL CHECK (btrim(name) <> ''),
    contact_person text,
    gst_number text UNIQUE,
    email text,
    phone text,
    address text,
    is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE customers (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    name text NOT NULL CHECK (btrim(name) <> ''),
    email text,
    phone text,
    address text,
    is_active boolean NOT NULL DEFAULT true
);
