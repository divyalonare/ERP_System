const base = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

export async function authRequest(path, token, credentials) {
    const headers = {};
    if (token) headers.Authorization = "Bearer " + token;
    if (credentials) headers["Content-Type"] = "application/json";
    let response;
    try {
        response = await fetch(base + "/auth/" + path, {
            method: path === "me" ? "GET" : "POST",
            headers,
            body: JSON.stringify(credentials),
            signal: AbortSignal.timeout(12000)
        });
    } catch {
        throw new Error("Couldn’t reach the server. Check your connection and try again.");
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data.message || "Request failed. Please try again.");
        error.status = response.status;
        throw error;
    }
    if ((path !== "logout" && !data.user) || (path === "login" && !data.token)) {
        throw new Error("Invalid server response. Check the API address.");
    }
    return data;
}
