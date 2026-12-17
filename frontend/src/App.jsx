import React, { useEffect, useState } from "react";

function App() {
    const [message, setMessage] = useState("");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {

        async function checkBackend() {
            try {
                const response = await fetch(
                    "http://localhost:5000/api/health"
                );

                if (!response.ok) {
                    throw new Error("Server responded with an error");
                }

                const data = await response.json();

                setMessage(data.message);

            } catch (err) {
                setError(err.message);

            } finally {
                setLoading(false);
            }
        }

        checkBackend();

    }, []);

    return (
        <div>
            <h1>Mini ERP System</h1>

            <p>Inventory, Purchase and Order Management</p>

            {loading && <p>Connecting to server...</p>}

            {error && <p>Connection failed: {error}</p>}

            {message && <p>{message}</p>}
        </div>
    );
}

export default App;