import json

import requests

import tools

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


FUNCTIONS = {"list_items": tools.list_items}


def chat(messages):
    response = requests.post(
    "http://localhost:11434/api/chat",
    json={
        "model": "qwen3.5:9b",
        "messages": messages,
        "tools": TOOLS,
        "think": False,
        "stream": False,
        "options": {"temperature": 0},
    },
    timeout=120,
)
    response.raise_for_status()
    return response.json()["message"]


def run(goal):
    messages = [{"role": "user", "content": goal}]
    for step in range(5):
        message = chat(messages)
        messages.append(message)

        calls = message.get("tool_calls")
        if not calls:
            return message["content"]

        for call in calls:
            name = call["function"]["name"]
            arguments = call["function"]["arguments"]
            result = FUNCTIONS[name](**arguments)
            print("tool:", name, arguments)
            messages.append(
                {"role": "tool", "tool_name": name, "content": json.dumps(result)}
            )

    return "Stopped: too many steps"


if __name__ == "__main__":
    print(run("What do I still need to buy?"))