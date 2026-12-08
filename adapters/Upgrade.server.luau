local Players = game:GetService("Players")
local storage = game:GetService("ReplicatedStorage")
local request = storage:WaitForChild("UpgradeAction")
local config = storage:WaitForChild("BuildConfig")
local price = config:WaitForChild("Price").Value
local strict = config:WaitForChild("Rule").Value == "gt"
local sessions = {}

local function eligible(balance)
    if strict then
        return balance > price
    end
    return balance >= price
end

local function describe(state)
    if state.level == 2 then
        return "升级成功"
    elseif eligible(state.balance) then
        return "可升级至 2 级"
    elseif state.balance < price then
        return string.format("还差 %d 金币", price - state.balance)
    end
    return "当前规则要求余额大于价格"
end

request.OnServerInvoke = function(player, action, seed)
    local state = sessions[player]
    if not state then
        state = {balance = 100, level = 1, seed = 100}
        sessions[player] = state
    end
    if action == "reset" and (seed == 80 or seed == 100 or seed == 120) then
        state.balance = seed
        state.seed = seed
        state.level = 1
    elseif action == "upgrade" and state.level == 1 and eligible(state.balance) then
        state.balance -= price
        state.level = 2
    end
    return {
        balance = state.balance,
        level = state.level,
        rate = state.level,
        seed = state.seed,
        eligible = state.level == 1 and eligible(state.balance),
        feedback = describe(state),
    }
end

Players.PlayerRemoving:Connect(function(player)
    sessions[player] = nil
end)
