import requests


TOOLS = [
    {
        "type" : "function",
        "function" : {
            "name" : "list_items",
            "description" : "Get every item on the shopping list, bought or not.",
            "parameters": {"type": "object", "properties": {}},
        },
    }
]


response = requests.post(
    "http://localhost:11434/api/chat",
    json={
        "model": "qwen3.5:9b",
        "messages": [{"role": "user", "content": "What is the capital of France?"}],
        "tools": TOOLS,
        "think": False,
        "stream": False,
        "options": {"temperature": 0},
    },
    timeout=120,
)
response.raise_for_status()
print(response.json()["message"])